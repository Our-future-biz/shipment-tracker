-- Baseline of the shipments database (December 2026). One file instead of the 121 migrations that
-- built it (0000-0120; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE TABLE public.cargo_dimension (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    container_id uuid,
    "position" integer DEFAULT 0 NOT NULL,
    pieces text DEFAULT ''::text NOT NULL,
    length_cm text DEFAULT ''::text NOT NULL,
    width_cm text DEFAULT ''::text NOT NULL,
    height_cm text DEFAULT ''::text NOT NULL,
    weight_per_pc_kg text DEFAULT ''::text NOT NULL,
    package_type text DEFAULT ''::text NOT NULL,
    stackable text DEFAULT ''::text NOT NULL,
    pallet_type text,
    adr_un text,
    adr_class text,
    adr_packing_group text,
    adr_limited_quantity boolean DEFAULT false NOT NULL,
    dimension_unit text DEFAULT 'cm'::text NOT NULL,
    volume_per_pc_m3 text DEFAULT ''::text NOT NULL,
    CONSTRAINT cargo_dimension_adr_packing_group_check CHECK ((adr_packing_group = ANY (ARRAY['I'::text, 'II'::text, 'III'::text]))),
    CONSTRAINT cargo_dimension_adr_un_check CHECK ((adr_un ~ '^[0-9]{4}$'::text)),
    CONSTRAINT cargo_dimension_dimension_unit_check CHECK ((dimension_unit = ANY (ARRAY['cm'::text, 'in'::text]))),
    CONSTRAINT cargo_dimension_pallet_type_check CHECK ((pallet_type = ANY (ARRAY['EUR'::text, 'INDUSTRIAL'::text, 'HALF'::text, 'QUARTER'::text, 'OTHER'::text])))
);

CREATE TABLE public.cargo_item (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    container_id uuid,
    "position" integer DEFAULT 0 NOT NULL,
    cargo_description text DEFAULT ''::text NOT NULL,
    hs_code text DEFAULT ''::text NOT NULL,
    pieces text DEFAULT ''::text NOT NULL,
    package_type text DEFAULT ''::text NOT NULL,
    gross_weight text DEFAULT ''::text NOT NULL,
    commercial_invoice_value text DEFAULT ''::text NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL
);

CREATE TABLE public.claim_time_limits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    sea_notice_days smallint DEFAULT 3 NOT NULL,
    air_notice_days smallint DEFAULT 14 NOT NULL,
    rail_notice_days smallint DEFAULT 7 NOT NULL,
    road_notice_days smallint DEFAULT 7 NOT NULL,
    sea_suit_months smallint DEFAULT 12 NOT NULL,
    air_suit_months smallint DEFAULT 24 NOT NULL,
    rail_suit_months smallint DEFAULT 12 NOT NULL,
    road_suit_months smallint DEFAULT 12 NOT NULL,
    confirmed_by_user_id uuid,
    confirmed_by text DEFAULT ''::text NOT NULL,
    confirmed_at timestamp with time zone,
    updated_by_user_id uuid,
    updated_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT claim_time_limits_confirmed_check CHECK (((NOT enabled) OR (confirmed_at IS NOT NULL))),
    CONSTRAINT claim_time_limits_numbers_check CHECK ((((sea_notice_days >= 1) AND (sea_notice_days <= 365)) AND ((air_notice_days >= 1) AND (air_notice_days <= 365)) AND ((rail_notice_days >= 1) AND (rail_notice_days <= 365)) AND ((road_notice_days >= 1) AND (road_notice_days <= 365)) AND ((sea_suit_months >= 1) AND (sea_suit_months <= 120)) AND ((air_suit_months >= 1) AND (air_suit_months <= 120)) AND ((rail_suit_months >= 1) AND (rail_suit_months <= 120)) AND ((road_suit_months >= 1) AND (road_suit_months <= 120))))
);

CREATE TABLE public.co_loading_box_cost (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    sailing_id uuid NOT NULL,
    container_no integer NOT NULL,
    kind text NOT NULL,
    amount numeric(14,2),
    currency text DEFAULT 'EUR'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    updated_by_id uuid,
    updated_by_name text DEFAULT ''::text NOT NULL,
    CONSTRAINT co_loading_box_cost_amount_check CHECK (((amount IS NULL) OR (amount >= (0)::numeric))),
    CONSTRAINT co_loading_box_cost_container_check CHECK ((container_no >= 1)),
    CONSTRAINT co_loading_box_cost_kind_check CHECK ((kind = ANY (ARRAY['origin'::text, 'ocean'::text, 'destination'::text])))
);

CREATE TABLE public.co_loading_box_cost_change (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    sailing_id uuid NOT NULL,
    container_no integer NOT NULL,
    kind text NOT NULL,
    old_amount numeric(14,2),
    old_currency text DEFAULT ''::text NOT NULL,
    old_note text DEFAULT ''::text NOT NULL,
    new_amount numeric(14,2),
    new_currency text DEFAULT ''::text NOT NULL,
    new_note text DEFAULT ''::text NOT NULL,
    changed_by_id uuid,
    changed_by_name text DEFAULT ''::text NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.co_loading_invoices_in (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    sailing_id uuid NOT NULL,
    cost_kind text NOT NULL,
    invoiced jsonb NOT NULL,
    confirmed_by_id uuid,
    confirmed_by_name text DEFAULT ''::text NOT NULL,
    confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT co_loading_invoices_in_cost_kind_check CHECK ((cost_kind = ANY (ARRAY['origin'::text, 'ocean'::text, 'destination'::text])))
);

CREATE TABLE public.co_loading_party_screening (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    sailing_id uuid,
    party_name text NOT NULL,
    name_key text NOT NULL,
    result text NOT NULL,
    lists text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    screened_by text DEFAULT ''::text NOT NULL,
    screened_by_user_id uuid,
    CONSTRAINT co_loading_party_screening_result_check CHECK ((result = ANY (ARRAY['clear'::text, 'possible_match'::text, 'match'::text])))
);

CREATE TABLE public.co_loading_sailing (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    service_id uuid NOT NULL,
    vessel text NOT NULL,
    voyage text DEFAULT ''::text NOT NULL,
    pol text NOT NULL,
    pod text NOT NULL,
    hub text NOT NULL,
    container_type text NOT NULL,
    created_by_id uuid,
    created_by_name text DEFAULT ''::text NOT NULL,
    container_count integer DEFAULT 1 NOT NULL,
    cutoff_date date,
    departure_date date,
    stage text DEFAULT 'open'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    note_by_name text DEFAULT ''::text NOT NULL,
    note_at timestamp with time zone,
    over_notified boolean DEFAULT false NOT NULL,
    master_job_id uuid,
    CONSTRAINT co_loading_sailing_stage_check CHECK ((stage = ANY (ARRAY['open'::text, 'closed'::text, 'departed'::text, 'arrived'::text, 'devanned'::text])))
);

CREATE TABLE public.co_loading_sailing_check (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    sailing_id uuid NOT NULL,
    step text NOT NULL,
    done_by_id uuid,
    done_by_name text DEFAULT ''::text NOT NULL,
    done_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.co_loading_sailing_shipment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    sailing_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    created_by_id uuid,
    created_by_name text DEFAULT ''::text NOT NULL,
    removed_by_id uuid,
    removed_by_name text DEFAULT ''::text NOT NULL,
    removed_reason text DEFAULT ''::text NOT NULL,
    moved_to_sailing_id uuid,
    removed_note text DEFAULT ''::text NOT NULL,
    linked_note text DEFAULT ''::text NOT NULL,
    linked_weight_kg numeric(12,1),
    linked_volume_cbm numeric(12,3),
    load_state text DEFAULT 'booked'::text NOT NULL,
    load_state_by_name text DEFAULT ''::text NOT NULL,
    load_state_at timestamp with time zone,
    dangerous_at_link boolean,
    dangerous_told_at timestamp with time zone,
    CONSTRAINT co_loading_sailing_shipment_load_state_check CHECK ((load_state = ANY (ARRAY['booked'::text, 'in_hub'::text, 'loaded'::text, 'short_shipped'::text])))
);

CREATE TABLE public.co_loading_service (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    name text NOT NULL,
    direction text NOT NULL,
    mode text NOT NULL,
    origin text DEFAULT ''::text NOT NULL,
    destination text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    created_by_id uuid,
    created_by_name text DEFAULT ''::text NOT NULL,
    closed_at timestamp with time zone,
    closed_by_id uuid,
    closed_by_name text DEFAULT ''::text NOT NULL,
    service_name text DEFAULT ''::text NOT NULL,
    frequency text DEFAULT ''::text NOT NULL,
    inland_weight_kg integer,
    default_box_costs jsonb,
    min_earning_per_wm numeric(14,2),
    money_updated_by_name text DEFAULT ''::text NOT NULL,
    money_updated_at timestamp with time zone,
    transit_days integer,
    hub_days integer,
    CONSTRAINT co_loading_service_direction_check CHECK ((direction = ANY (ARRAY['import'::text, 'export'::text]))),
    CONSTRAINT co_loading_service_mode_check CHECK ((mode = ANY (ARRAY['sea_lcl'::text, 'sea_fcl'::text, 'air'::text, 'rail'::text, 'road'::text])))
);

CREATE TABLE public.co_loading_setting (
    company_id uuid NOT NULL,
    planning_volume_pct integer NOT NULL,
    updated_by_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    checklist_import jsonb,
    checklist_export jsonb,
    waiting_from date,
    CONSTRAINT co_loading_setting_planning_pct_check CHECK (((planning_volume_pct >= 50) AND (planning_volume_pct <= 100)))
);

CREATE TABLE public.commercial_invoice (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    invoice_number text DEFAULT ''::text NOT NULL,
    value text DEFAULT ''::text NOT NULL,
    currency text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.container (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    container_number text DEFAULT ''::text NOT NULL,
    seal_number text DEFAULT ''::text NOT NULL,
    type text DEFAULT ''::text NOT NULL,
    teu text DEFAULT ''::text NOT NULL,
    packages text DEFAULT ''::text NOT NULL,
    package_type text DEFAULT ''::text NOT NULL,
    gross_weight text DEFAULT ''::text NOT NULL,
    volume text DEFAULT ''::text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    company_id uuid NOT NULL,
    free_time_days integer,
    free_time_from text DEFAULT 'discharge'::text NOT NULL,
    last_free_day date
);

CREATE TABLE public.customs_office_request (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    from_office text NOT NULL,
    to_office text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_by_id uuid NOT NULL,
    requested_by_name text DEFAULT ''::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by_id uuid,
    decided_by_name text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    comment text DEFAULT ''::text NOT NULL,
    answer_seen_at timestamp with time zone,
    CONSTRAINT customs_office_request_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);

CREATE TABLE public.document_change_request (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    attachment_id uuid NOT NULL,
    file_name text NOT NULL,
    document_type text DEFAULT ''::text NOT NULL,
    new_file_name text NOT NULL,
    new_file_type text DEFAULT ''::text NOT NULL,
    new_file_size integer DEFAULT 0 NOT NULL,
    new_storage_key text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_by_id uuid NOT NULL,
    requested_by_name text DEFAULT ''::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by_id uuid,
    decided_by_name text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    comment text DEFAULT ''::text NOT NULL,
    answer_seen_at timestamp with time zone,
    CONSTRAINT document_change_request_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);

CREATE TABLE public.master_job (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    mcz_number text NOT NULL,
    company_id uuid NOT NULL,
    freight_mode text DEFAULT ''::text NOT NULL,
    trade_direction text DEFAULT ''::text NOT NULL,
    incoterm_origin text DEFAULT ''::text NOT NULL,
    incoterm_destination text DEFAULT ''::text NOT NULL,
    booking_number text DEFAULT ''::text NOT NULL,
    closing_date date,
    destination text DEFAULT ''::text NOT NULL,
    shipper text DEFAULT ''::text NOT NULL,
    shipper_id uuid,
    consignee text DEFAULT ''::text NOT NULL,
    consignee_id uuid,
    load_type text DEFAULT ''::text NOT NULL,
    service_name text DEFAULT ''::text NOT NULL,
    shipping_line text DEFAULT ''::text NOT NULL,
    pol text DEFAULT ''::text NOT NULL,
    pod text DEFAULT ''::text NOT NULL,
    estimated_departure date,
    estimated_arrival date,
    actual_departure date,
    actual_arrival date,
    eta_warehouse date,
    warehouse_received_date date,
    release_depot text DEFAULT ''::text NOT NULL,
    redelivery_reference text DEFAULT ''::text NOT NULL,
    redelivery_depot text DEFAULT ''::text NOT NULL,
    supplier_pic text DEFAULT ''::text NOT NULL,
    master_bol_number text DEFAULT ''::text NOT NULL,
    master_bol_type text DEFAULT ''::text NOT NULL,
    vessel text DEFAULT ''::text NOT NULL,
    voyage text DEFAULT ''::text NOT NULL,
    pcs text DEFAULT ''::text NOT NULL,
    type_of_packages text DEFAULT ''::text NOT NULL,
    total_weight_tons text DEFAULT ''::text NOT NULL,
    total_volume_cbm text DEFAULT ''::text NOT NULL,
    vgm_closing date,
    si_closing date,
    release_reference text DEFAULT ''::text NOT NULL,
    equipment text DEFAULT ''::text NOT NULL,
    closing_time text DEFAULT ''::text NOT NULL,
    vgm_closing_time text DEFAULT ''::text NOT NULL,
    si_closing_time text DEFAULT ''::text NOT NULL,
    ams_deadline date,
    ams_deadline_time text DEFAULT ''::text NOT NULL,
    isf_deadline date,
    isf_deadline_time text DEFAULT ''::text NOT NULL,
    hub text DEFAULT ''::text NOT NULL,
    person_in_charge text DEFAULT ''::text NOT NULL,
    holiday_cover text DEFAULT ''::text NOT NULL,
    created_by text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.master_job_container (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    master_job_id uuid NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    container_number text DEFAULT ''::text NOT NULL,
    seal_number text DEFAULT ''::text NOT NULL,
    type text DEFAULT ''::text NOT NULL,
    shipment_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL
);

CREATE TABLE public.master_job_document (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    master_job_id uuid NOT NULL,
    file_name text NOT NULL,
    file_size bigint DEFAULT 0 NOT NULL,
    file_type text DEFAULT ''::text NOT NULL,
    storage_key text DEFAULT ''::text NOT NULL,
    document_type text DEFAULT ''::text NOT NULL,
    uploaded_by_id uuid
);

CREATE TABLE public.shipment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    job_number text NOT NULL,
    shipper text DEFAULT ''::text NOT NULL,
    consignee text DEFAULT ''::text NOT NULL,
    personal_reference text DEFAULT ''::text NOT NULL,
    booking_number text DEFAULT ''::text NOT NULL,
    load_type text DEFAULT ''::text NOT NULL,
    shipping_line text DEFAULT ''::text NOT NULL,
    pol text DEFAULT ''::text NOT NULL,
    pod text DEFAULT ''::text NOT NULL,
    destination text DEFAULT ''::text NOT NULL,
    hs_code text DEFAULT ''::text NOT NULL,
    cargo_description text DEFAULT ''::text NOT NULL,
    house_bol_number text DEFAULT ''::text NOT NULL,
    master_bol_number text DEFAULT ''::text NOT NULL,
    house_bol_type text DEFAULT ''::text NOT NULL,
    master_bol_type text DEFAULT ''::text NOT NULL,
    vessel text DEFAULT ''::text NOT NULL,
    voyage text DEFAULT ''::text NOT NULL,
    pcs text DEFAULT ''::text NOT NULL,
    total_weight_tons numeric(14,4),
    total_volume_cbm numeric(14,4),
    cargo_origin text DEFAULT ''::text NOT NULL,
    country_code text DEFAULT ''::text NOT NULL,
    origin text DEFAULT ''::text NOT NULL,
    estimated_departure date,
    estimated_arrival date,
    trade_direction text DEFAULT ''::text NOT NULL,
    agent text DEFAULT ''::text NOT NULL,
    incoterm_origin text DEFAULT ''::text NOT NULL,
    incoterm_destination text DEFAULT ''::text NOT NULL,
    commercial_invoice_value numeric(14,2),
    status text DEFAULT 'active'::text NOT NULL,
    customs_status text DEFAULT ''::text NOT NULL,
    master_job_id uuid,
    shipments_date date,
    department text DEFAULT ''::text NOT NULL,
    person_in_charge text DEFAULT ''::text NOT NULL,
    holiday_cover text DEFAULT ''::text NOT NULL,
    customer text DEFAULT ''::text NOT NULL,
    customer_pic text DEFAULT ''::text NOT NULL,
    customer_reference text DEFAULT ''::text NOT NULL,
    pickup_address text DEFAULT ''::text NOT NULL,
    delivery_address text DEFAULT ''::text NOT NULL,
    free_comments text DEFAULT ''::text NOT NULL,
    freight_mode text DEFAULT ''::text NOT NULL,
    agent_pic text DEFAULT ''::text NOT NULL,
    service_type text DEFAULT ''::text NOT NULL,
    insurance text DEFAULT ''::text NOT NULL,
    cargo_readiness_date date,
    pickup_date date,
    pickup_time text DEFAULT ''::text NOT NULL,
    closing_date date,
    eta_warehouse date,
    planned_delivery_date date,
    planned_delivery_time text DEFAULT ''::text NOT NULL,
    commercial_invoice text DEFAULT ''::text NOT NULL,
    credit_check text DEFAULT ''::text NOT NULL,
    approved_by text DEFAULT ''::text NOT NULL,
    booking_confirmation text DEFAULT ''::text NOT NULL,
    customs_procedure text DEFAULT ''::text NOT NULL,
    equipment_delivery text DEFAULT ''::text NOT NULL,
    supplier_pic text DEFAULT ''::text NOT NULL,
    vgm text DEFAULT ''::text NOT NULL,
    shipping_instructions text DEFAULT ''::text NOT NULL,
    ams text DEFAULT ''::text NOT NULL,
    isf text DEFAULT ''::text NOT NULL,
    bol_draft text DEFAULT ''::text NOT NULL,
    switch_bol text DEFAULT ''::text NOT NULL,
    switch_bol_approved_by text DEFAULT ''::text NOT NULL,
    switch_bol_number text DEFAULT ''::text NOT NULL,
    container_count_1 text DEFAULT ''::text NOT NULL,
    container_length_1 text DEFAULT ''::text NOT NULL,
    container_type_1 text DEFAULT ''::text NOT NULL,
    container_count_2 text DEFAULT ''::text NOT NULL,
    container_length_2 text DEFAULT ''::text NOT NULL,
    container_type_2 text DEFAULT ''::text NOT NULL,
    container_count_3 text DEFAULT ''::text NOT NULL,
    container_length_3 text DEFAULT ''::text NOT NULL,
    container_type_3 text DEFAULT ''::text NOT NULL,
    container_count_4 text DEFAULT ''::text NOT NULL,
    container_length_4 text DEFAULT ''::text NOT NULL,
    container_type_4 text DEFAULT ''::text NOT NULL,
    sales_number text DEFAULT ''::text NOT NULL,
    selling numeric(14,2) DEFAULT '0'::numeric NOT NULL,
    quote_validity text DEFAULT ''::text NOT NULL,
    validity_status text DEFAULT ''::text NOT NULL,
    claim text DEFAULT 'No'::text NOT NULL,
    created_by text DEFAULT ''::text NOT NULL,
    actual_departure date,
    actual_arrival date,
    buying numeric(14,2) DEFAULT '0'::numeric NOT NULL,
    customer_id uuid,
    shipper_id uuid,
    consignee_id uuid,
    sales_person text DEFAULT ''::text NOT NULL,
    shipper_contact text DEFAULT ''::text NOT NULL,
    consignee_contact text DEFAULT ''::text NOT NULL,
    shipper_opening_from text DEFAULT ''::text NOT NULL,
    shipper_opening_to text DEFAULT ''::text NOT NULL,
    consignee_opening_from text DEFAULT ''::text NOT NULL,
    consignee_opening_to text DEFAULT ''::text NOT NULL,
    type_of_packages text DEFAULT ''::text NOT NULL,
    service_name text DEFAULT ''::text NOT NULL,
    invoicing_status text DEFAULT ''::text NOT NULL,
    company_id uuid NOT NULL,
    equipment_delivery_date date,
    house_bol_release text DEFAULT ''::text NOT NULL,
    mrn text DEFAULT ''::text NOT NULL,
    cs_recv_invoice text DEFAULT ''::text NOT NULL,
    cs_recv_packing text DEFAULT ''::text NOT NULL,
    vgm_closing date,
    si_closing date,
    release_reference text DEFAULT ''::text NOT NULL,
    release_depot text DEFAULT ''::text NOT NULL,
    redelivery_reference text DEFAULT ''::text NOT NULL,
    redelivery_depot text DEFAULT ''::text NOT NULL,
    warehouse_received_date date,
    warehouse_released_date date,
    warehouse_reference text DEFAULT ''::text NOT NULL,
    warehouse_truck text DEFAULT ''::text NOT NULL,
    plate_number text DEFAULT ''::text NOT NULL,
    customs_priority text DEFAULT 'Standard'::text NOT NULL,
    customs_deadline text DEFAULT ''::text NOT NULL,
    principal_party_id uuid,
    principal_party text DEFAULT ''::text NOT NULL,
    freight_payable_at text DEFAULT ''::text NOT NULL,
    hub text DEFAULT ''::text NOT NULL,
    cfs text DEFAULT ''::text NOT NULL,
    created_from_quote boolean DEFAULT false NOT NULL,
    pickup_site_id uuid,
    pickup_postcode text,
    pickup_country text,
    delivery_site_id uuid,
    delivery_postcode text,
    delivery_country text,
    actual_delivery_date date,
    dangerous text DEFAULT ''::text NOT NULL,
    out_of_gauge text DEFAULT ''::text NOT NULL,
    temperature_controlled text DEFAULT ''::text NOT NULL,
    customer_pic_contact_id uuid,
    shipper_contact_id uuid,
    consignee_contact_id uuid,
    closing_time text DEFAULT ''::text NOT NULL,
    vgm_closing_time text DEFAULT ''::text NOT NULL,
    si_closing_time text DEFAULT ''::text NOT NULL,
    ams_deadline date,
    ams_deadline_time text DEFAULT ''::text NOT NULL,
    isf_deadline date,
    isf_deadline_time text DEFAULT ''::text NOT NULL,
    equipment_delivery_time text DEFAULT ''::text NOT NULL,
    job_number_final boolean DEFAULT false NOT NULL,
    customs_office text DEFAULT ''::text NOT NULL,
    carrier_code text DEFAULT ''::text NOT NULL,
    agent_id uuid,
    agent_pic_contact_id uuid,
    originals_received_date date,
    telex_release_received_date date,
    delivery_order_date date,
    person_in_charge_user_id uuid,
    holiday_cover_user_id uuid,
    cancel_reason text DEFAULT ''::text NOT NULL,
    delivery_phone text DEFAULT ''::text NOT NULL,
    delivery_notes text DEFAULT ''::text NOT NULL,
    booked_dimensions jsonb DEFAULT '[]'::jsonb,
    CONSTRAINT shipment_cs_recv_invoice_check CHECK ((cs_recv_invoice = ANY (ARRAY[''::text, 'yes'::text, 'no'::text]))),
    CONSTRAINT shipment_cs_recv_packing_check CHECK ((cs_recv_packing = ANY (ARRAY[''::text, 'yes'::text, 'no'::text]))),
    CONSTRAINT shipment_customs_priority_check CHECK ((customs_priority = ANY (ARRAY['Standard'::text, 'Urgent'::text])))
);

CREATE TABLE public.shipment_absence_cover (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    absence_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    absent_user_id uuid NOT NULL,
    absent_email text NOT NULL,
    absent_name text DEFAULT ''::text NOT NULL,
    from_date date NOT NULL,
    to_date date NOT NULL,
    cover_email text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    set_at timestamp with time zone,
    cleared_at timestamp with time zone,
    outcome text,
    CONSTRAINT shipment_absence_cover_cleared_check CHECK (((cleared_at IS NULL) = (outcome IS NULL))),
    CONSTRAINT shipment_absence_cover_outcome_check CHECK (((outcome IS NULL) OR (outcome = ANY (ARRAY['cleared'::text, 'changed'::text, 'gone'::text]))))
);

CREATE TABLE public.shipment_alert_read (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    user_id uuid NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.shipment_attachment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    file_name text NOT NULL,
    file_size bigint DEFAULT 0 NOT NULL,
    file_type text DEFAULT ''::text NOT NULL,
    storage_key text DEFAULT ''::text NOT NULL,
    company_id uuid NOT NULL,
    document_type text DEFAULT ''::text NOT NULL,
    customs_status text DEFAULT ''::text NOT NULL,
    customs_note text DEFAULT ''::text NOT NULL,
    customs_reviewed_at timestamp with time zone,
    customs_reviewed_by_id uuid,
    uploaded_by_id uuid,
    comment_id uuid,
    source_ref text DEFAULT ''::text NOT NULL,
    CONSTRAINT shipment_attachment_customs_status_check CHECK ((customs_status = ANY (ARRAY[''::text, 'approved'::text, 'declined'::text])))
);

CREATE TABLE public.shipment_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    shipment_id uuid NOT NULL,
    user_id uuid NOT NULL,
    field text NOT NULL,
    old_value text,
    new_value text,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    company_id uuid NOT NULL
);

CREATE TABLE public.shipment_claim (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    kind text NOT NULL,
    cargo_state text DEFAULT ''::text CONSTRAINT shipment_claim_cargo_state_not_null1 NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    supplier text DEFAULT ''::text NOT NULL,
    invoice_number text DEFAULT ''::text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    amount text DEFAULT ''::text NOT NULL,
    notice_date date,
    supplier_invoice_id uuid,
    claim_amount numeric(14,2),
    claim_currency text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    closed_at timestamp with time zone,
    closed_by text DEFAULT ''::text NOT NULL,
    owner_user_id uuid,
    owner_name text DEFAULT ''::text NOT NULL,
    insurer_notified_on date,
    settled_amount numeric(14,2),
    settled_currency text DEFAULT ''::text NOT NULL,
    trucking_exception_id uuid,
    haulier_customer_id uuid,
    trucking_cargo_exception_id uuid,
    decision_by_user_id uuid,
    CONSTRAINT shipment_claim_kind_check CHECK ((kind = ANY (ARRAY['cargo'::text, 'cost'::text]))),
    CONSTRAINT shipment_claim_status_check CHECK ((((kind = 'cost'::text) AND (status = ANY (ARRAY['open'::text, 'accepted'::text, 'rejected'::text, 'withdrawn'::text]))) OR ((kind = 'cargo'::text) AND (status = ANY (ARRAY['open'::text, 'notified'::text, 'with_insurer'::text, 'settled'::text, 'rejected'::text, 'withdrawn'::text])))))
);

CREATE TABLE public.shipment_comment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    author_id uuid NOT NULL,
    message text NOT NULL,
    company_id uuid NOT NULL,
    mentioned_user_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    struck_at timestamp with time zone
);

CREATE TABLE public.shipment_comment_read (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    user_id uuid NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.shipment_customer_link (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    token_hash text NOT NULL,
    created_by_id uuid NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by_id uuid,
    last_opened_at timestamp with time zone
);

CREATE TABLE public.shipment_customer_notice (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    kind text NOT NULL,
    channel text DEFAULT 'email'::text NOT NULL,
    told_to text DEFAULT ''::text NOT NULL,
    subject text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    eta_pod date,
    eta_warehouse date,
    planned_delivery date,
    told_by_id uuid,
    CONSTRAINT shipment_customer_notice_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'phone'::text, 'other'::text]))),
    CONSTRAINT shipment_customer_notice_kind_check CHECK ((kind = ANY (ARRAY['status'::text, 'arrival_notice'::text, 'eta_change'::text, 'delivery_advice'::text, 'pod_sent'::text, 'draft_sent'::text, 'bl_provided'::text, 'sailed'::text, 'rolled'::text])))
);

CREATE TABLE public.shipment_cutoff_dismissal (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    cutoff text NOT NULL,
    cutoff_date date NOT NULL,
    reason text NOT NULL,
    dismissed_by_id uuid NOT NULL,
    dismissed_by_name text DEFAULT ''::text NOT NULL,
    CONSTRAINT shipment_cutoff_dismissal_cutoff_check CHECK ((cutoff = ANY (ARRAY['closingDate'::text, 'vgmClosing'::text, 'siClosing'::text, 'amsDeadline'::text, 'isfDeadline'::text])))
);

CREATE TABLE public.shipment_event_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    event jsonb NOT NULL,
    acting_user_id text NOT NULL,
    acting_role text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    last_error text DEFAULT ''::text NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT shipment_event_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'cancelled'::text])))
);

CREATE TABLE public.shipment_import_instruction (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    token_hash text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    prefill jsonb NOT NULL,
    answers jsonb,
    created_by text DEFAULT ''::text NOT NULL,
    created_by_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    submitted_at timestamp with time zone,
    decided_by text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    reason text DEFAULT ''::text NOT NULL,
    approved_answers jsonb,
    CONSTRAINT shipment_import_instruction_status_check CHECK ((status = ANY (ARRAY['open'::text, 'submitted'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text])))
);

CREATE TABLE public.shipment_note (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    text text NOT NULL,
    author_id uuid,
    done_at timestamp with time zone,
    done_by_id uuid,
    pinned boolean DEFAULT false NOT NULL,
    details text DEFAULT ''::text NOT NULL,
    due_date date,
    pinned_at timestamp with time zone
);

CREATE TABLE public.shipment_notes_read (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    user_id uuid NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.shipment_push_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    target text NOT NULL,
    changes jsonb NOT NULL,
    acting_user_id text NOT NULL,
    acting_role text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    last_error text DEFAULT ''::text NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT shipment_push_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT shipment_push_outbox_target_check CHECK ((target = ANY (ARRAY['trucking'::text, 'warehouse'::text])))
);

CREATE TABLE public.shipment_ref_counter (
    company_id uuid NOT NULL,
    sequence text NOT NULL,
    last bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT shipment_ref_counter_sequence_check CHECK ((sequence = ANY (ARRAY['CZ'::text, 'MCZ'::text])))
);

CREATE TABLE public.shipment_release_override (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    kind text NOT NULL,
    reason text NOT NULL,
    invoices jsonb DEFAULT '[]'::jsonb NOT NULL,
    checked boolean NOT NULL,
    by_user_id uuid NOT NULL,
    by text DEFAULT ''::text NOT NULL,
    idempotency_key text,
    CONSTRAINT shipment_release_override_kind_check CHECK ((kind = ANY (ARRAY['house_bol'::text, 'warehouse_released'::text])))
);

CREATE TABLE public.shipment_release_request (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    what text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_by_id uuid NOT NULL,
    requested_by_name text DEFAULT ''::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by_id uuid,
    decided_by_name text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    comment text DEFAULT ''::text NOT NULL,
    answer_seen_at timestamp with time zone,
    used_at timestamp with time zone,
    used_by_id uuid,
    used_by_name text DEFAULT ''::text NOT NULL,
    closed_at timestamp with time zone,
    closed_why text,
    closed_by_id uuid,
    closed_by_name text DEFAULT ''::text NOT NULL,
    close_reason text DEFAULT ''::text NOT NULL,
    CONSTRAINT shipment_release_request_closed_why_check CHECK (((closed_why IS NULL) OR (closed_why = ANY (ARRAY['released'::text, 'withdrawn'::text])))),
    CONSTRAINT shipment_release_request_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'closed'::text]))),
    CONSTRAINT shipment_release_request_what_check CHECK ((what = ANY (ARRAY['house_bol'::text, 'warehouse'::text])))
);

CREATE TABLE public.shipment_task (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    task_key text NOT NULL,
    completed boolean DEFAULT false NOT NULL,
    completed_at timestamp with time zone,
    completed_by_id uuid,
    company_id uuid NOT NULL
);

CREATE TABLE public.shipment_tracking_event (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    container_number text DEFAULT ''::text NOT NULL,
    kind text NOT NULL,
    occurred_on date NOT NULL,
    occurred_at timestamp with time zone,
    place text DEFAULT ''::text NOT NULL,
    locode text DEFAULT ''::text NOT NULL,
    vessel text DEFAULT ''::text NOT NULL,
    voyage text DEFAULT ''::text NOT NULL,
    source text DEFAULT 'user'::text NOT NULL,
    external_id text DEFAULT ''::text NOT NULL,
    recorded_by_id uuid,
    note text DEFAULT ''::text NOT NULL,
    payload jsonb,
    effect text DEFAULT 'none'::text NOT NULL,
    effect_field text DEFAULT ''::text NOT NULL,
    effect_value date,
    decided_by_id uuid,
    decided_at timestamp with time zone,
    resolved_at timestamp with time zone,
    resolved_by_id uuid,
    CONSTRAINT shipment_tracking_event_effect_check CHECK ((effect = ANY (ARRAY['none'::text, 'proposed'::text, 'applied'::text, 'dismissed'::text]))),
    CONSTRAINT shipment_tracking_event_source_check CHECK ((source = ANY (ARRAY['user'::text, 'master_job'::text, 'warehouse'::text, 'trucking'::text, 'customs'::text, 'document'::text, 'carrier'::text, 'system'::text])))
);

CREATE TABLE public.shipment_tracking_read (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    user_id uuid NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.user_preference (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    pref_key text NOT NULL,
    value jsonb DEFAULT '{}'::jsonb NOT NULL
);

ALTER TABLE ONLY public.cargo_dimension
    ADD CONSTRAINT cargo_dimension_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cargo_item
    ADD CONSTRAINT cargo_item_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.claim_time_limits
    ADD CONSTRAINT claim_time_limits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.co_loading_box_cost_change
    ADD CONSTRAINT co_loading_box_cost_change_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.co_loading_box_cost
    ADD CONSTRAINT co_loading_box_cost_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.co_loading_invoices_in
    ADD CONSTRAINT co_loading_invoices_in_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.co_loading_party_screening
    ADD CONSTRAINT co_loading_party_screening_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.co_loading_sailing_check
    ADD CONSTRAINT co_loading_sailing_check_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.co_loading_sailing
    ADD CONSTRAINT co_loading_sailing_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.co_loading_sailing_shipment
    ADD CONSTRAINT co_loading_sailing_shipment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.co_loading_service
    ADD CONSTRAINT co_loading_service_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.co_loading_setting
    ADD CONSTRAINT co_loading_setting_pkey PRIMARY KEY (company_id);

ALTER TABLE ONLY public.commercial_invoice
    ADD CONSTRAINT commercial_invoice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.container
    ADD CONSTRAINT container_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customs_office_request
    ADD CONSTRAINT customs_office_request_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.document_change_request
    ADD CONSTRAINT document_change_request_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.master_job_container
    ADD CONSTRAINT master_job_container_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.master_job_document
    ADD CONSTRAINT master_job_document_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.master_job
    ADD CONSTRAINT master_job_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_absence_cover
    ADD CONSTRAINT shipment_absence_cover_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_alert_read
    ADD CONSTRAINT shipment_alert_read_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_alert_read
    ADD CONSTRAINT shipment_alert_read_user_shipment_uq UNIQUE (user_id, shipment_id);

ALTER TABLE ONLY public.shipment_attachment
    ADD CONSTRAINT shipment_attachment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_audit
    ADD CONSTRAINT shipment_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_claim
    ADD CONSTRAINT shipment_claim_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_comment
    ADD CONSTRAINT shipment_comment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_comment_read
    ADD CONSTRAINT shipment_comment_read_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_comment_read
    ADD CONSTRAINT shipment_comment_read_user_shipment_uq UNIQUE (user_id, shipment_id);

ALTER TABLE ONLY public.shipment_customer_link
    ADD CONSTRAINT shipment_customer_link_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_customer_notice
    ADD CONSTRAINT shipment_customer_notice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_cutoff_dismissal
    ADD CONSTRAINT shipment_cutoff_dismissal_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_event_outbox
    ADD CONSTRAINT shipment_event_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_import_instruction
    ADD CONSTRAINT shipment_import_instruction_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_note
    ADD CONSTRAINT shipment_note_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_notes_read
    ADD CONSTRAINT shipment_notes_read_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_notes_read
    ADD CONSTRAINT shipment_notes_read_user_shipment_uq UNIQUE (user_id, shipment_id);

ALTER TABLE ONLY public.shipment
    ADD CONSTRAINT shipment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_push_outbox
    ADD CONSTRAINT shipment_push_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_ref_counter
    ADD CONSTRAINT shipment_ref_counter_company_id_sequence_pk PRIMARY KEY (company_id, sequence);

ALTER TABLE ONLY public.shipment_release_override
    ADD CONSTRAINT shipment_release_override_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_release_request
    ADD CONSTRAINT shipment_release_request_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_task
    ADD CONSTRAINT shipment_task_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_tracking_event
    ADD CONSTRAINT shipment_tracking_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_tracking_read
    ADD CONSTRAINT shipment_tracking_read_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shipment_tracking_read
    ADD CONSTRAINT shipment_tracking_read_user_shipment_uq UNIQUE (user_id, shipment_id);

ALTER TABLE ONLY public.user_preference
    ADD CONSTRAINT user_preference_pkey PRIMARY KEY (id);

CREATE INDEX cargo_dimension_company_id_idx ON public.cargo_dimension USING btree (company_id, created_at);

CREATE INDEX cargo_dimension_container_id_idx ON public.cargo_dimension USING btree (container_id);

CREATE INDEX cargo_dimension_shipment_id_idx ON public.cargo_dimension USING btree (shipment_id);

CREATE INDEX cargo_item_company_id_idx ON public.cargo_item USING btree (company_id, created_at);

CREATE INDEX cargo_item_container_id_idx ON public.cargo_item USING btree (container_id);

CREATE INDEX cargo_item_shipment_id_idx ON public.cargo_item USING btree (shipment_id);

CREATE UNIQUE INDEX claim_time_limits_company_unique ON public.claim_time_limits USING btree (company_id);

CREATE INDEX co_loading_box_cost_change_sailing_idx ON public.co_loading_box_cost_change USING btree (company_id, sailing_id, changed_at);

CREATE INDEX co_loading_box_cost_company_id_idx ON public.co_loading_box_cost USING btree (company_id, created_at);

CREATE UNIQUE INDEX co_loading_box_cost_one_per_kind ON public.co_loading_box_cost USING btree (company_id, sailing_id, container_no, kind);

CREATE INDEX co_loading_invoices_in_company_id_idx ON public.co_loading_invoices_in USING btree (company_id, created_at);

CREATE UNIQUE INDEX co_loading_invoices_in_one_live ON public.co_loading_invoices_in USING btree (company_id, sailing_id, cost_kind) WHERE (deleted_at IS NULL);

CREATE INDEX co_loading_party_screening_company_id_idx ON public.co_loading_party_screening USING btree (company_id, created_at);

CREATE INDEX co_loading_party_screening_name_idx ON public.co_loading_party_screening USING btree (company_id, name_key, created_at);

CREATE INDEX co_loading_party_screening_shipment_idx ON public.co_loading_party_screening USING btree (company_id, shipment_id, name_key, created_at);

CREATE INDEX co_loading_sailing_check_company_id_idx ON public.co_loading_sailing_check USING btree (company_id);

CREATE UNIQUE INDEX co_loading_sailing_check_one_per_step ON public.co_loading_sailing_check USING btree (company_id, sailing_id, step);

CREATE INDEX co_loading_sailing_company_id_idx ON public.co_loading_sailing USING btree (company_id, created_at);

CREATE UNIQUE INDEX co_loading_sailing_one_master_job ON public.co_loading_sailing USING btree (company_id, master_job_id) WHERE ((master_job_id IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX co_loading_sailing_service_idx ON public.co_loading_sailing USING btree (company_id, service_id, created_at);

CREATE INDEX co_loading_sailing_shipment_company_id_idx ON public.co_loading_sailing_shipment USING btree (company_id, created_at);

CREATE UNIQUE INDEX co_loading_sailing_shipment_one_sailing ON public.co_loading_sailing_shipment USING btree (company_id, shipment_id) WHERE (deleted_at IS NULL);

CREATE INDEX co_loading_sailing_shipment_sailing_idx ON public.co_loading_sailing_shipment USING btree (company_id, sailing_id);

CREATE INDEX co_loading_service_company_id_idx ON public.co_loading_service USING btree (company_id, created_at);

CREATE UNIQUE INDEX co_loading_service_name_unique ON public.co_loading_service USING btree (company_id, lower(name)) WHERE (deleted_at IS NULL);

CREATE UNIQUE INDEX co_loading_service_one_open_lane ON public.co_loading_service USING btree (company_id, lower(TRIM(BOTH FROM service_name)), (
CASE
    WHEN (mode = ANY (ARRAY['sea_lcl'::text, 'sea_fcl'::text])) THEN 'sea'::text
    ELSE mode
END)) WHERE ((closed_at IS NULL) AND (deleted_at IS NULL));

CREATE INDEX commercial_invoice_company_id_idx ON public.commercial_invoice USING btree (company_id, created_at);

CREATE INDEX commercial_invoice_shipment_id_idx ON public.commercial_invoice USING btree (shipment_id);

CREATE INDEX container_company_id_idx ON public.container USING btree (company_id, created_at);

CREATE INDEX container_company_number_idx ON public.container USING btree (company_id, container_number);

CREATE INDEX container_shipment_id_idx ON public.container USING btree (shipment_id);

CREATE INDEX customs_office_request_company_id_idx ON public.customs_office_request USING btree (company_id, created_at);

CREATE UNIQUE INDEX customs_office_request_one_pending_unique ON public.customs_office_request USING btree (company_id, shipment_id) WHERE ((status = 'pending'::text) AND (deleted_at IS NULL));

CREATE INDEX customs_office_request_requested_by_idx ON public.customs_office_request USING btree (company_id, requested_by_id);

CREATE INDEX customs_office_request_shipment_id_idx ON public.customs_office_request USING btree (shipment_id);

CREATE INDEX document_change_request_company_id_idx ON public.document_change_request USING btree (company_id, created_at);

CREATE UNIQUE INDEX document_change_request_one_pending_unique ON public.document_change_request USING btree (company_id, attachment_id) WHERE ((status = 'pending'::text) AND (deleted_at IS NULL));

CREATE INDEX document_change_request_requested_by_idx ON public.document_change_request USING btree (company_id, requested_by_id);

CREATE INDEX document_change_request_shipment_id_idx ON public.document_change_request USING btree (shipment_id);

CREATE INDEX master_job_company_id_idx ON public.master_job USING btree (company_id, created_at);

CREATE UNIQUE INDEX master_job_company_mcz_unique ON public.master_job USING btree (company_id, mcz_number) WHERE (deleted_at IS NULL);

CREATE INDEX master_job_consignee_id_idx ON public.master_job USING btree (company_id, consignee_id);

CREATE INDEX master_job_container_company_id_idx ON public.master_job_container USING btree (company_id, created_at);

CREATE INDEX master_job_container_master_job_id_idx ON public.master_job_container USING btree (master_job_id);

CREATE INDEX master_job_document_company_id_idx ON public.master_job_document USING btree (company_id, created_at);

CREATE INDEX master_job_document_master_job_id_idx ON public.master_job_document USING btree (master_job_id);

CREATE INDEX master_job_shipper_id_idx ON public.master_job USING btree (company_id, shipper_id);

CREATE INDEX shipment_absence_cover_open_idx ON public.shipment_absence_cover USING btree (company_id) WHERE (cleared_at IS NULL);

CREATE UNIQUE INDEX shipment_absence_cover_open_unique ON public.shipment_absence_cover USING btree (absence_id, shipment_id) WHERE (cleared_at IS NULL);

CREATE INDEX shipment_absence_cover_shipment_id_idx ON public.shipment_absence_cover USING btree (shipment_id);

CREATE INDEX shipment_agent_id_idx ON public.shipment USING btree (company_id, agent_id);

CREATE INDEX shipment_agent_pic_contact_id_idx ON public.shipment USING btree (company_id, agent_pic_contact_id);

CREATE INDEX shipment_alert_read_company_id_idx ON public.shipment_alert_read USING btree (company_id, created_at);

CREATE INDEX shipment_alert_read_user_idx ON public.shipment_alert_read USING btree (user_id);

CREATE INDEX shipment_attachment_approved_reviewed_idx ON public.shipment_attachment USING btree (company_id, customs_reviewed_at) WHERE (customs_status = 'approved'::text);

CREATE INDEX shipment_attachment_comment_id_idx ON public.shipment_attachment USING btree (comment_id);

CREATE INDEX shipment_attachment_company_id_idx ON public.shipment_attachment USING btree (company_id, created_at);

CREATE INDEX shipment_attachment_shipment_id_idx ON public.shipment_attachment USING btree (shipment_id);

CREATE UNIQUE INDEX shipment_attachment_source_ref_uq ON public.shipment_attachment USING btree (company_id, shipment_id, source_ref) WHERE ((source_ref <> ''::text) AND (deleted_at IS NULL));

CREATE INDEX shipment_audit_changed_at_idx ON public.shipment_audit USING btree (changed_at);

CREATE INDEX shipment_audit_company_changed_at_idx ON public.shipment_audit USING btree (company_id, changed_at);

CREATE INDEX shipment_audit_company_id_idx ON public.shipment_audit USING btree (company_id);

CREATE INDEX shipment_audit_shipment_id_idx ON public.shipment_audit USING btree (shipment_id);

CREATE INDEX shipment_claim_company_id_idx ON public.shipment_claim USING btree (company_id, created_at);

CREATE INDEX shipment_claim_shipment_id_idx ON public.shipment_claim USING btree (shipment_id);

CREATE INDEX shipment_claim_supplier_invoice_idx ON public.shipment_claim USING btree (company_id, supplier_invoice_id) WHERE ((supplier_invoice_id IS NOT NULL) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX shipment_claim_trucking_cargo_exception_unique ON public.shipment_claim USING btree (company_id, trucking_cargo_exception_id) WHERE (trucking_cargo_exception_id IS NOT NULL);

CREATE UNIQUE INDEX shipment_claim_trucking_exception_unique ON public.shipment_claim USING btree (company_id, trucking_exception_id) WHERE (trucking_exception_id IS NOT NULL);

CREATE INDEX shipment_comment_company_id_idx ON public.shipment_comment USING btree (company_id, created_at);

CREATE INDEX shipment_comment_mentioned_user_ids_idx ON public.shipment_comment USING gin (mentioned_user_ids);

CREATE INDEX shipment_comment_read_company_id_idx ON public.shipment_comment_read USING btree (company_id, created_at);

CREATE INDEX shipment_comment_read_user_idx ON public.shipment_comment_read USING btree (user_id);

CREATE INDEX shipment_comment_shipment_id_idx ON public.shipment_comment USING btree (shipment_id);

CREATE INDEX shipment_company_id_idx ON public.shipment USING btree (company_id, created_at);

CREATE UNIQUE INDEX shipment_company_job_number_unique ON public.shipment USING btree (company_id, job_number) WHERE (deleted_at IS NULL);

CREATE INDEX shipment_consignee_contact_id_idx ON public.shipment USING btree (company_id, consignee_contact_id);

CREATE INDEX shipment_consignee_id_idx ON public.shipment USING btree (company_id, consignee_id);

CREATE INDEX shipment_customer_id_idx ON public.shipment USING btree (customer_id);

CREATE INDEX shipment_customer_link_company_id_idx ON public.shipment_customer_link USING btree (company_id, created_at);

CREATE UNIQUE INDEX shipment_customer_link_live_uq ON public.shipment_customer_link USING btree (shipment_id) WHERE ((revoked_at IS NULL) AND (deleted_at IS NULL));

CREATE INDEX shipment_customer_link_shipment_idx ON public.shipment_customer_link USING btree (shipment_id);

CREATE UNIQUE INDEX shipment_customer_link_token_uq ON public.shipment_customer_link USING btree (token_hash);

CREATE INDEX shipment_customer_notice_company_id_idx ON public.shipment_customer_notice USING btree (company_id, created_at);

CREATE INDEX shipment_customer_notice_shipment_idx ON public.shipment_customer_notice USING btree (shipment_id, created_at);

CREATE INDEX shipment_customer_pic_contact_id_idx ON public.shipment USING btree (company_id, customer_pic_contact_id);

CREATE INDEX shipment_cutoff_dismissal_company_id_idx ON public.shipment_cutoff_dismissal USING btree (company_id, created_at);

CREATE UNIQUE INDEX shipment_cutoff_dismissal_live_unique ON public.shipment_cutoff_dismissal USING btree (company_id, shipment_id, cutoff, cutoff_date) WHERE (deleted_at IS NULL);

CREATE INDEX shipment_cutoff_dismissal_shipment_id_idx ON public.shipment_cutoff_dismissal USING btree (shipment_id);

CREATE INDEX shipment_event_outbox_company_id_idx ON public.shipment_event_outbox USING btree (company_id, created_at);

CREATE INDEX shipment_event_outbox_due_idx ON public.shipment_event_outbox USING btree (next_attempt_at) WHERE (status = 'pending'::text);

CREATE INDEX shipment_event_outbox_shipment_idx ON public.shipment_event_outbox USING btree (shipment_id, created_at);

CREATE UNIQUE INDEX shipment_import_instruction_live_uq ON public.shipment_import_instruction USING btree (shipment_id) WHERE (status = ANY (ARRAY['open'::text, 'submitted'::text]));

CREATE INDEX shipment_import_instruction_shipment_idx ON public.shipment_import_instruction USING btree (shipment_id, created_at);

CREATE UNIQUE INDEX shipment_import_instruction_token_idx ON public.shipment_import_instruction USING btree (token_hash);

CREATE INDEX shipment_import_instruction_waiting_idx ON public.shipment_import_instruction USING btree (company_id, created_by_user_id, status);

CREATE INDEX shipment_master_job_id_idx ON public.shipment USING btree (master_job_id);

CREATE INDEX shipment_note_company_id_idx ON public.shipment_note USING btree (company_id, created_at);

CREATE INDEX shipment_note_shipment_id_idx ON public.shipment_note USING btree (shipment_id);

CREATE INDEX shipment_notes_read_company_id_idx ON public.shipment_notes_read USING btree (company_id, created_at);

CREATE INDEX shipment_notes_read_user_idx ON public.shipment_notes_read USING btree (user_id);

CREATE INDEX shipment_principal_party_id_idx ON public.shipment USING btree (company_id, principal_party_id);

CREATE INDEX shipment_push_outbox_company_id_idx ON public.shipment_push_outbox USING btree (company_id, created_at);

CREATE INDEX shipment_push_outbox_due_idx ON public.shipment_push_outbox USING btree (next_attempt_at) WHERE (status = 'pending'::text);

CREATE INDEX shipment_push_outbox_shipment_idx ON public.shipment_push_outbox USING btree (shipment_id, created_at);

CREATE INDEX shipment_release_override_company_id_idx ON public.shipment_release_override USING btree (company_id, created_at);

CREATE UNIQUE INDEX shipment_release_override_idempotency_key_idx ON public.shipment_release_override USING btree (company_id, idempotency_key);

CREATE INDEX shipment_release_override_shipment_idx ON public.shipment_release_override USING btree (shipment_id, created_at);

CREATE INDEX shipment_release_request_company_id_idx ON public.shipment_release_request USING btree (company_id, created_at);

CREATE UNIQUE INDEX shipment_release_request_one_pending_unique ON public.shipment_release_request USING btree (company_id, shipment_id, what) WHERE ((status = 'pending'::text) AND (deleted_at IS NULL));

CREATE INDEX shipment_release_request_requested_by_idx ON public.shipment_release_request USING btree (company_id, requested_by_id);

CREATE INDEX shipment_release_request_shipment_id_idx ON public.shipment_release_request USING btree (shipment_id);

CREATE INDEX shipment_shipper_contact_id_idx ON public.shipment USING btree (company_id, shipper_contact_id);

CREATE INDEX shipment_shipper_id_idx ON public.shipment USING btree (company_id, shipper_id);

CREATE INDEX shipment_status_idx ON public.shipment USING btree (status);

CREATE INDEX shipment_task_company_id_idx ON public.shipment_task USING btree (company_id, created_at);

CREATE UNIQUE INDEX shipment_task_company_shipment_key_uq ON public.shipment_task USING btree (company_id, shipment_id, task_key) WHERE (deleted_at IS NULL);

CREATE INDEX shipment_task_shipment_id_idx ON public.shipment_task USING btree (shipment_id);

CREATE INDEX shipment_tracking_event_company_id_idx ON public.shipment_tracking_event USING btree (company_id, created_at);

CREATE UNIQUE INDEX shipment_tracking_event_external_uq ON public.shipment_tracking_event USING btree (company_id, shipment_id, source, external_id) WHERE ((external_id <> ''::text) AND (deleted_at IS NULL));

CREATE INDEX shipment_tracking_event_proposed_idx ON public.shipment_tracking_event USING btree (company_id, effect) WHERE (effect = 'proposed'::text);

CREATE INDEX shipment_tracking_event_shipment_idx ON public.shipment_tracking_event USING btree (shipment_id, occurred_on);

CREATE INDEX shipment_tracking_read_company_id_idx ON public.shipment_tracking_read USING btree (company_id, created_at);

CREATE INDEX shipment_tracking_read_user_idx ON public.shipment_tracking_read USING btree (user_id);

CREATE INDEX user_preference_company_id_idx ON public.user_preference USING btree (company_id, created_at);

CREATE UNIQUE INDEX user_preference_user_key_unique ON public.user_preference USING btree (company_id, user_id, pref_key) WHERE (deleted_at IS NULL);

ALTER TABLE ONLY public.cargo_dimension
    ADD CONSTRAINT cargo_dimension_container_id_container_id_fk FOREIGN KEY (container_id) REFERENCES public.container(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cargo_dimension
    ADD CONSTRAINT cargo_dimension_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cargo_item
    ADD CONSTRAINT cargo_item_container_id_container_id_fk FOREIGN KEY (container_id) REFERENCES public.container(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cargo_item
    ADD CONSTRAINT cargo_item_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.co_loading_party_screening
    ADD CONSTRAINT co_loading_party_screening_shipment_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.commercial_invoice
    ADD CONSTRAINT commercial_invoice_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.container
    ADD CONSTRAINT container_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customs_office_request
    ADD CONSTRAINT customs_office_request_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.document_change_request
    ADD CONSTRAINT document_change_request_attachment_id_shipment_attachment_id_fk FOREIGN KEY (attachment_id) REFERENCES public.shipment_attachment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.document_change_request
    ADD CONSTRAINT document_change_request_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.master_job_container
    ADD CONSTRAINT master_job_container_master_job_id_master_job_id_fk FOREIGN KEY (master_job_id) REFERENCES public.master_job(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.master_job_document
    ADD CONSTRAINT master_job_document_master_job_id_master_job_id_fk FOREIGN KEY (master_job_id) REFERENCES public.master_job(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_absence_cover
    ADD CONSTRAINT shipment_absence_cover_shipment_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_alert_read
    ADD CONSTRAINT shipment_alert_read_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_attachment
    ADD CONSTRAINT shipment_attachment_comment_id_shipment_comment_id_fk FOREIGN KEY (comment_id) REFERENCES public.shipment_comment(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.shipment_attachment
    ADD CONSTRAINT shipment_attachment_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_audit
    ADD CONSTRAINT shipment_audit_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_claim
    ADD CONSTRAINT shipment_claim_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_comment_read
    ADD CONSTRAINT shipment_comment_read_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_comment
    ADD CONSTRAINT shipment_comment_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_customer_link
    ADD CONSTRAINT shipment_customer_link_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_customer_notice
    ADD CONSTRAINT shipment_customer_notice_shipment_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_cutoff_dismissal
    ADD CONSTRAINT shipment_cutoff_dismissal_shipment_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_event_outbox
    ADD CONSTRAINT shipment_event_outbox_shipment_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_import_instruction
    ADD CONSTRAINT shipment_import_instruction_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment
    ADD CONSTRAINT shipment_master_job_id_master_job_id_fk FOREIGN KEY (master_job_id) REFERENCES public.master_job(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.shipment_note
    ADD CONSTRAINT shipment_note_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_notes_read
    ADD CONSTRAINT shipment_notes_read_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_push_outbox
    ADD CONSTRAINT shipment_push_outbox_shipment_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_release_override
    ADD CONSTRAINT shipment_release_override_shipment_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_release_request
    ADD CONSTRAINT shipment_release_request_shipment_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_task
    ADD CONSTRAINT shipment_task_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_tracking_event
    ADD CONSTRAINT shipment_tracking_event_shipment_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shipment_tracking_read
    ADD CONSTRAINT shipment_tracking_read_shipment_id_shipment_id_fk FOREIGN KEY (shipment_id) REFERENCES public.shipment(id) ON DELETE CASCADE;
