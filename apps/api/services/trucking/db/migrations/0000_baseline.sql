-- Baseline of the trucking database (December 2026). One file instead of the 40 migrations that
-- built it (0000-0039; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

CREATE FUNCTION public.trucking_event_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND coalesce(current_setting('trucking.retention', true), '') = 'on'
    AND NEW.id = OLD.id
    AND NEW.company_id = OLD.company_id
    AND NEW.kind = OLD.kind
    AND NEW.customer_id IS NOT DISTINCT FROM OLD.customer_id
    AND NEW.consignment_id IS NOT DISTINCT FROM OLD.consignment_id
    AND NEW.trip_id IS NOT DISTINCT FROM OLD.trip_id
    AND NEW.by_user_id IS NOT DISTINCT FROM OLD.by_user_id
    AND NEW.by_name = OLD.by_name
    AND NEW.at = OLD.at
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Trucking events cannot be changed or deleted';
END;
$$;

CREATE FUNCTION public.trucking_internal_charge_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'trucking_internal_charge is append-only: write an ADJUSTMENT instead';
END;
$$;

CREATE FUNCTION public.trucking_internal_charge_open_month() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM trucking_internal_month m WHERE m.company_id = NEW.company_id AND m.month = NEW.month) THEN
    RAISE EXCEPTION 'internal billing month % is closed: write an ADJUSTMENT into an open month', NEW.month;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.trucking_internal_closed_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% rows never change once written', TG_TABLE_NAME;
END;
$$;

CREATE TABLE public.trucking_bell_seen (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    trip_id uuid NOT NULL,
    kind text NOT NULL,
    seen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trucking_bell_seen_kind_check CHECK ((kind = ANY (ARRAY['REJECTED'::text, 'NOT_CONFIRMED'::text, 'SELL_LIST_ENDING'::text])))
);

CREATE TABLE public.trucking_consignment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    ref text NOT NULL,
    shipment_id uuid NOT NULL,
    job_number text DEFAULT ''::text NOT NULL,
    customer_id uuid NOT NULL,
    customer_name text DEFAULT ''::text NOT NULL,
    quote_number text,
    scope text DEFAULT 'FTL'::text NOT NULL,
    service_level text,
    status text DEFAULT 'BOOKED'::text NOT NULL,
    pickup_date date NOT NULL,
    pickup_time text,
    pickup jsonb NOT NULL,
    delivery jsonb NOT NULL,
    load jsonb NOT NULL,
    promised_date date,
    chargeable_kg numeric(12,2),
    sell jsonb,
    sell_czk numeric(14,2),
    est_buy_czk numeric(14,2),
    below_floor boolean DEFAULT false NOT NULL,
    margin_approval jsonb,
    trip_id uuid,
    confirmed_at timestamp with time zone,
    confirmed_by text,
    picked_up_at timestamp with time zone,
    picked_up_by text,
    delivered_at timestamp with time zone,
    delivered_by text,
    pod_received_at timestamp with time zone,
    pod_received_by text,
    pod_source text,
    ready_to_bill_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancelled_by text,
    cancel_reason text,
    created_by_user_id uuid,
    version integer DEFAULT 1 NOT NULL,
    self_delivered boolean DEFAULT false NOT NULL,
    last_mile text,
    partner_haulier_customer_id uuid,
    gate_in_at timestamp with time zone,
    gate_out_at timestamp with time zone,
    promised_final boolean DEFAULT false NOT NULL,
    department text DEFAULT ''::text NOT NULL,
    internal boolean DEFAULT false NOT NULL,
    avizace jsonb,
    notices jsonb DEFAULT '[]'::jsonb NOT NULL,
    pod_checked_at timestamp with time zone,
    pod_checked_by text,
    pod_checked_by_user_id uuid,
    pod_condition text,
    pod_remarks text DEFAULT ''::text NOT NULL,
    promised_time text,
    first_promised_date date,
    first_promised_time text,
    promise_changes jsonb DEFAULT '[]'::jsonb NOT NULL,
    personal_data_cleared_at timestamp with time zone,
    returned jsonb,
    CONSTRAINT trucking_consignment_cancelled_check CHECK (((status = 'CANCELLED'::text) = (cancelled_at IS NOT NULL))),
    CONSTRAINT trucking_consignment_last_mile_check CHECK (((last_mile IS NULL) OR (last_mile = ANY (ARRAY['OWN_RUN'::text, 'PARTNER'::text])))),
    CONSTRAINT trucking_consignment_pod_check_check CHECK ((((pod_checked_at IS NULL) OR (pod_received_at IS NOT NULL)) AND ((pod_condition IS NULL) OR (pod_condition = ANY (ARRAY['CLEAN'::text, 'REMARKS'::text]))))),
    CONSTRAINT trucking_consignment_pod_source_check CHECK (((pod_source IS NULL) OR (pod_source = ANY (ARRAY['USER'::text, 'HAULIER'::text])))),
    CONSTRAINT trucking_consignment_ref_check CHECK ((ref ~ '^TCZ[0-9]{10}$'::text)),
    CONSTRAINT trucking_consignment_scope_check CHECK ((scope = ANY (ARRAY['FTL'::text, 'LTL'::text]))),
    CONSTRAINT trucking_consignment_stamp_order_check CHECK ((((delivered_at IS NULL) OR (picked_up_at IS NOT NULL) OR (gate_in_at IS NOT NULL)) AND ((pod_received_at IS NULL) OR (delivered_at IS NOT NULL)) AND ((ready_to_bill_at IS NULL) OR (pod_received_at IS NOT NULL)))),
    CONSTRAINT trucking_consignment_status_check CHECK ((status = ANY (ARRAY['BOOKED'::text, 'PLANNED'::text, 'ORDERED'::text, 'CONFIRMED'::text, 'PICKED_UP'::text, 'AT_HUB'::text, 'ON_LINEHAUL'::text, 'OUT_FOR_DELIVERY'::text, 'DELIVERED'::text, 'POD_RECEIVED'::text, 'READY_TO_BILL'::text, 'CANCELLED'::text])))
);

CREATE TABLE public.trucking_dispatcher_contact (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    mobile text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.trucking_document (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    consignment_id uuid NOT NULL,
    kind text NOT NULL,
    file_name text NOT NULL,
    content_type text NOT NULL,
    size_bytes integer NOT NULL,
    sha256 text NOT NULL,
    storage_key text NOT NULL,
    source text NOT NULL,
    uploaded_by_user_id uuid,
    uploaded_by text DEFAULT ''::text NOT NULL,
    haulier_condition text,
    haulier_remarks text DEFAULT ''::text NOT NULL,
    CONSTRAINT trucking_document_haulier_condition_check CHECK (((haulier_condition IS NULL) OR (haulier_condition = ANY (ARRAY['CLEAN'::text, 'REMARKS'::text])))),
    CONSTRAINT trucking_document_kind_check CHECK ((kind = ANY (ARRAY['POD'::text, 'CMR'::text, 'DELIVERY_NOTE'::text, 'ADR_DOCUMENT'::text, 'OTHER'::text]))),
    CONSTRAINT trucking_document_source_check CHECK ((source = ANY (ARRAY['USER'::text, 'HAULIER'::text])))
);

CREATE TABLE public.trucking_event (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    kind text NOT NULL,
    customer_id uuid,
    by_user_id uuid,
    by_name text DEFAULT ''::text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    payload jsonb NOT NULL,
    consignment_id uuid,
    trip_id uuid
);

CREATE TABLE public.trucking_exception (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    consignment_id uuid NOT NULL,
    leg_id uuid,
    kind text NOT NULL,
    failed_reason text,
    cause text DEFAULT 'UNKNOWN'::text NOT NULL,
    decision text DEFAULT 'PENDING'::text NOT NULL,
    amount numeric(14,2),
    currency text DEFAULT 'CZK'::text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    pieces integer,
    waiting_minutes integer,
    warehouse_exception_id uuid,
    created_by_user_id uuid,
    created_by text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    decided_by text,
    decision_reason text,
    claim_target_kind text,
    claim_target_id uuid,
    claim_haulier_customer_id uuid,
    closed_at timestamp with time zone,
    closed_by text,
    close_note text,
    photos jsonb DEFAULT '[]'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    claim_filed boolean DEFAULT false NOT NULL,
    trip_id uuid,
    haulier_customer_id uuid,
    haulier_extra numeric(14,2),
    haulier_extra_currency text,
    haulier_extra_trip_id uuid,
    job_claim_id uuid,
    job_claim_opened boolean DEFAULT false NOT NULL,
    CONSTRAINT trucking_exception_amount_check CHECK (((decision <> ALL (ARRAY['CHARGE_CUSTOMER'::text, 'CLAIM_HAULIER'::text])) OR (amount > (0)::numeric))),
    CONSTRAINT trucking_exception_cause_check CHECK ((cause = ANY (ARRAY['CUSTOMER'::text, 'HAULIER'::text, 'US'::text, 'UNKNOWN'::text]))),
    CONSTRAINT trucking_exception_claim_kind_check CHECK (((claim_target_kind IS NULL) OR (claim_target_kind = ANY (ARRAY['TRIP'::text, 'PARTNER_LEG'::text])))),
    CONSTRAINT trucking_exception_closed_check CHECK (((closed_at IS NULL) OR (decision <> 'PENDING'::text))),
    CONSTRAINT trucking_exception_currency_check CHECK ((currency = ANY (ARRAY['CZK'::text, 'EUR'::text]))),
    CONSTRAINT trucking_exception_decision_check CHECK ((decision = ANY (ARRAY['CHARGE_CUSTOMER'::text, 'CLAIM_HAULIER'::text, 'ABSORB'::text, 'PENDING'::text]))),
    CONSTRAINT trucking_exception_failed_reason_check CHECK (((failed_reason IS NULL) OR (failed_reason = ANY (ARRAY['CLOSED'::text, 'ABSENT'::text, 'REFUSED'::text, 'WRONG_ADDRESS'::text, 'REFUSED_DAMAGED'::text, 'NO_AVIZACE'::text, 'OTHER'::text])))),
    CONSTRAINT trucking_exception_kind_check CHECK ((kind = ANY (ARRAY['FAILED_DELIVERY'::text, 'DAMAGE'::text, 'SHORTAGE'::text, 'OVERAGE'::text, 'WAITING_TIME'::text, 'REDELIVERY'::text, 'NO_SHOW'::text, 'OTHER'::text])))
);

CREATE TABLE public.trucking_fuel_index (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    month text NOT NULL,
    percent numeric(6,3) NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT trucking_fuel_index_month_check CHECK ((month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text)),
    CONSTRAINT trucking_fuel_index_percent_check CHECK (((percent >= (0)::numeric) AND (percent <= (100)::numeric)))
);

CREATE TABLE public.trucking_gate_event (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid,
    position_id text NOT NULL,
    wcz_ref text DEFAULT ''::text NOT NULL,
    kind text NOT NULL,
    stamp_kind text DEFAULT ''::text NOT NULL,
    at timestamp with time zone NOT NULL,
    user_id text DEFAULT ''::text NOT NULL,
    CONSTRAINT trucking_gate_event_kind_check CHECK ((kind = ANY (ARRAY['gateIn'::text, 'gateOut'::text, 'voided'::text])))
);

CREATE TABLE public.trucking_haulier_invoice (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    haulier_customer_id uuid NOT NULL,
    haulier_name text DEFAULT ''::text NOT NULL,
    invoice_number text NOT NULL,
    invoice_number_key text NOT NULL,
    issue_date date NOT NULL,
    due_date date,
    duzp date,
    currency text NOT NULL,
    total_net numeric(14,2) NOT NULL,
    vat_amount numeric(14,2) NOT NULL,
    total_gross numeric(14,2) NOT NULL,
    bank_account text NOT NULL,
    bank_account_published boolean,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    block_reasons jsonb DEFAULT '[]'::jsonb NOT NULL,
    difference numeric(14,2) DEFAULT 0 NOT NULL,
    approved_at timestamp with time zone,
    approved_by_user_id uuid,
    approved_by text,
    approval_reason text,
    rejected_at timestamp with time zone,
    rejected_by_user_id uuid,
    rejected_by text,
    reject_reason text,
    file_name text,
    file_content_type text,
    file_size_bytes integer,
    file_sha256 text,
    file_storage_key text,
    created_by_user_id uuid,
    created_by text DEFAULT ''::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    hold_reasons jsonb DEFAULT '[]'::jsonb NOT NULL,
    paid_on date,
    paid_at timestamp with time zone,
    paid_by_user_id uuid,
    paid_by text,
    entered_by_user_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    received_on date,
    stated_due_date date,
    haulier_vat_id text DEFAULT ''::text NOT NULL,
    haulier_country text DEFAULT ''::text NOT NULL,
    kind text DEFAULT 'INVOICE'::text NOT NULL,
    credits_invoice_id uuid,
    credits_invoice_number text DEFAULT ''::text NOT NULL,
    difference_decision jsonb,
    pohoda_export_id uuid,
    pohoda_exported_at timestamp with time zone,
    pohoda_by_hand_by text,
    pohoda_by_hand_reason text,
    CONSTRAINT trucking_haulier_invoice_approved_check CHECK (((status <> 'APPROVED'::text) OR ((approved_at IS NOT NULL) AND (block_reasons = '[]'::jsonb)))),
    CONSTRAINT trucking_haulier_invoice_currency_check CHECK ((currency = ANY (ARRAY['CZK'::text, 'EUR'::text]))),
    CONSTRAINT trucking_haulier_invoice_gross_check CHECK ((abs(((total_gross - total_net) - vat_amount)) <= 0.50)),
    CONSTRAINT trucking_haulier_invoice_kind_check CHECK (((kind = ANY (ARRAY['INVOICE'::text, 'CREDIT_NOTE'::text])) AND ((kind = 'CREDIT_NOTE'::text) = (credits_invoice_id IS NOT NULL)))),
    CONSTRAINT trucking_haulier_invoice_paid_check CHECK (((paid_on IS NULL) OR (status = 'APPROVED'::text))),
    CONSTRAINT trucking_haulier_invoice_rejected_check CHECK (((status = 'REJECTED'::text) = (rejected_at IS NOT NULL))),
    CONSTRAINT trucking_haulier_invoice_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'MATCHED'::text, 'NEEDS_APPROVAL'::text, 'APPROVED'::text, 'BLOCKED'::text, 'REJECTED'::text])))
);

CREATE TABLE public.trucking_haulier_invoice_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    target_kind text NOT NULL,
    target_id uuid NOT NULL,
    target_ref text DEFAULT ''::text NOT NULL,
    expected numeric(14,2) NOT NULL,
    claimed numeric(14,2) DEFAULT 0 NOT NULL,
    invoiced numeric(14,2) NOT NULL,
    currency text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    live boolean DEFAULT true NOT NULL,
    allocations jsonb DEFAULT '[]'::jsonb NOT NULL,
    credit boolean DEFAULT false NOT NULL,
    price_currency text,
    price_expected numeric(14,2),
    rate numeric(12,6),
    CONSTRAINT trucking_haulier_invoice_line_currency_check CHECK ((currency = ANY (ARRAY['CZK'::text, 'EUR'::text]))),
    CONSTRAINT trucking_haulier_invoice_line_kind_check CHECK ((target_kind = ANY (ARRAY['TRIP'::text, 'PARTNER_LEG'::text])))
);

CREATE TABLE public.trucking_haulier_link (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    trip_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT trucking_haulier_link_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.trucking_haulier_profile (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    insurer text DEFAULT ''::text NOT NULL,
    insurance_policy_no text DEFAULT ''::text NOT NULL,
    insurance_limit numeric(14,2),
    insurance_currency text DEFAULT 'EUR'::text NOT NULL,
    insurance_valid_to date,
    licence_no text DEFAULT ''::text NOT NULL,
    licence_valid_to date,
    licence_unlimited boolean DEFAULT true NOT NULL,
    adr_capable boolean DEFAULT false NOT NULL,
    vehicle_types jsonb DEFAULT '[]'::jsonb NOT NULL,
    payment_days integer DEFAULT 30 NOT NULL,
    currency text DEFAULT 'CZK'::text NOT NULL,
    vat_unreliable boolean DEFAULT false NOT NULL,
    bank_account_published boolean DEFAULT false NOT NULL,
    vat_checked_at date,
    cost_split_basis text DEFAULT 'chargeable_weight'::text NOT NULL,
    blocked boolean DEFAULT false NOT NULL,
    block_reason text DEFAULT ''::text NOT NULL,
    blocked_at timestamp with time zone,
    blocked_by text,
    notes text DEFAULT ''::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    bank_accounts jsonb DEFAULT '[]'::jsonb NOT NULL,
    bank_accounts_changed_at timestamp with time zone,
    bank_accounts_changed_by_user_id uuid,
    bank_accounts_changed_by text,
    bank_accounts_confirmation text DEFAULT ''::text NOT NULL,
    bank_accounts_confirmed_by text DEFAULT ''::text NOT NULL,
    vetted jsonb,
    approved_at timestamp with time zone,
    approved_by_user_id uuid,
    approved_by text,
    certificates jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT trucking_haulier_profile_currency_check CHECK (((currency = ANY (ARRAY['CZK'::text, 'EUR'::text])) AND (insurance_currency = ANY (ARRAY['CZK'::text, 'EUR'::text])))),
    CONSTRAINT trucking_haulier_profile_payment_days_check CHECK ((payment_days >= 0)),
    CONSTRAINT trucking_haulier_profile_split_check CHECK ((cost_split_basis = ANY (ARRAY['chargeable_weight'::text, 'ldm'::text, 'pallet_places'::text])))
);

CREATE TABLE public.trucking_internal_charge (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    month text NOT NULL,
    consignment_id uuid NOT NULL,
    consignment_ref text NOT NULL,
    shipment_id uuid NOT NULL,
    job_number text DEFAULT ''::text NOT NULL,
    department text NOT NULL,
    delivered_at timestamp with time zone NOT NULL,
    service_level text,
    chargeable_kg numeric(12,2),
    tariff_version_id uuid,
    amount numeric(14,2) NOT NULL,
    currency text DEFAULT 'CZK'::text NOT NULL,
    kind text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    not_priced boolean DEFAULT false NOT NULL,
    exception_id uuid,
    reverses_id uuid,
    created_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT trucking_internal_charge_currency_check CHECK ((currency = 'CZK'::text)),
    CONSTRAINT trucking_internal_charge_kind_check CHECK ((kind = ANY (ARRAY['CHARGE'::text, 'EXCEPTION'::text, 'ADJUSTMENT'::text]))),
    CONSTRAINT trucking_internal_charge_month_check CHECK ((month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text)),
    CONSTRAINT trucking_internal_charge_not_priced_check CHECK (((NOT not_priced) OR (amount = (0)::numeric)))
);

CREATE TABLE public.trucking_internal_month (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    month text NOT NULL,
    status text DEFAULT 'CLOSED'::text NOT NULL,
    closed_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_by text DEFAULT ''::text NOT NULL,
    closed_by_user_id uuid,
    CONSTRAINT trucking_internal_month_month_check CHECK ((month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'::text)),
    CONSTRAINT trucking_internal_month_status_check CHECK ((status = 'CLOSED'::text))
);

CREATE TABLE public.trucking_internal_statement (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    number text NOT NULL,
    month text NOT NULL,
    department text NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    issued_by text DEFAULT ''::text NOT NULL,
    amount numeric(14,2) NOT NULL,
    line_count integer NOT NULL,
    CONSTRAINT trucking_internal_statement_number_check CHECK ((number ~ '^ICZ[0-9]{8}$'::text))
);

CREATE TABLE public.trucking_leg (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    consignment_id uuid NOT NULL,
    trip_id uuid,
    seq integer DEFAULT 1 NOT NULL,
    kind text DEFAULT 'DIRECT'::text NOT NULL,
    status text DEFAULT 'OPEN'::text NOT NULL,
    from_text text DEFAULT ''::text NOT NULL,
    to_text text DEFAULT ''::text NOT NULL,
    from_postcode text DEFAULT ''::text NOT NULL,
    to_postcode text DEFAULT ''::text NOT NULL,
    haulier_customer_id uuid,
    depot_site_id uuid,
    buy jsonb,
    cost_share_czk numeric(14,2),
    buy_repriced_at timestamp with time zone,
    buy_repriced_by text,
    CONSTRAINT trucking_leg_kind_check CHECK ((kind = ANY (ARRAY['DIRECT'::text, 'PICKUP'::text, 'LINEHAUL'::text, 'DELIVERY'::text]))),
    CONSTRAINT trucking_leg_status_check CHECK ((status = ANY (ARRAY['OPEN'::text, 'PLANNED'::text, 'DONE'::text]))),
    CONSTRAINT trucking_leg_trip_check CHECK (((trip_id IS NULL) OR (status <> 'OPEN'::text)))
);

CREATE TABLE public.trucking_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    consignment_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    kind text NOT NULL,
    payload jsonb NOT NULL,
    acting_user_id text NOT NULL,
    acting_role text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    last_error text DEFAULT ''::text NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT trucking_outbox_kind_check CHECK ((kind = ANY (ARRAY['planned'::text, 'plate'::text, 'delivered'::text, 'billing'::text, 'costs'::text, 'expect_arrival'::text, 'expect_departure'::text, 'cancel_expected'::text, 'real_costs'::text, 'pod'::text, 'delivery_advice'::text, 'stamp'::text, 'claim'::text, 'exception_notice'::text]))),
    CONSTRAINT trucking_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'cancelled'::text])))
);

CREATE TABLE public.trucking_payment_tracking (
    id integer DEFAULT 1 NOT NULL,
    since timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trucking_payment_tracking_one_row CHECK ((id = 1))
);

CREATE TABLE public.trucking_pohoda_export (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    from_date date NOT NULL,
    to_date date NOT NULL,
    documents integer DEFAULT 0 NOT NULL,
    invoice_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    file_name text NOT NULL,
    file_sha256 text NOT NULL,
    file_base64 text NOT NULL,
    created_by_user_id uuid,
    created_by text DEFAULT ''::text NOT NULL,
    skipped jsonb DEFAULT '[]'::jsonb NOT NULL
);

CREATE TABLE public.trucking_portal_login_throttle (
    key text NOT NULL,
    failures integer DEFAULT 0 NOT NULL,
    window_started_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    lock_level integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trucking_portal_login_throttle_failures_check CHECK ((failures >= 0))
);

CREATE TABLE public.trucking_portal_session (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    absolute_expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    ip text DEFAULT ''::text NOT NULL,
    user_agent text DEFAULT ''::text NOT NULL,
    CONSTRAINT trucking_portal_session_expiry_check CHECK ((expires_at <= absolute_expires_at)),
    CONSTRAINT trucking_portal_session_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE public.trucking_portal_token (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trucking_portal_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT trucking_portal_token_kind_check CHECK ((kind = ANY (ARRAY['INVITE'::text, 'RESET'::text])))
);

CREATE TABLE public.trucking_portal_user (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    haulier_customer_id uuid NOT NULL,
    email text NOT NULL,
    name text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    password_hash text,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone,
    created_by uuid NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    lock_level integer DEFAULT 0 NOT NULL,
    CONSTRAINT trucking_portal_user_email_check CHECK (((email = lower(email)) AND ((length(email) >= 3) AND (length(email) <= 254)))),
    CONSTRAINT trucking_portal_user_failed_check CHECK ((failed_attempts >= 0)),
    CONSTRAINT trucking_portal_user_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'DISABLED'::text])))
);

CREATE TABLE public.trucking_preferred_lane (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    origin_postcode_from text NOT NULL,
    origin_postcode_to text NOT NULL,
    dest_postcode_from text NOT NULL,
    dest_postcode_to text NOT NULL,
    service_kind text DEFAULT 'ANY'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    CONSTRAINT trucking_preferred_lane_kind_check CHECK ((service_kind = ANY (ARRAY['ANY'::text, 'LTL'::text, 'FTL'::text, 'LINEHAUL'::text]))),
    CONSTRAINT trucking_preferred_lane_postcode_check CHECK (((origin_postcode_from ~ '^[0-9]{5}$'::text) AND (origin_postcode_to ~ '^[0-9]{5}$'::text) AND (dest_postcode_from ~ '^[0-9]{5}$'::text) AND (dest_postcode_to ~ '^[0-9]{5}$'::text) AND (origin_postcode_from <= origin_postcode_to) AND (dest_postcode_from <= dest_postcode_to)))
);

CREATE TABLE public.trucking_rate_gap (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    side text NOT NULL,
    scope text NOT NULL,
    service_level text DEFAULT ''::text NOT NULL,
    postcode text NOT NULL,
    reason text NOT NULL,
    count integer DEFAULT 1 NOT NULL,
    first_at timestamp with time zone DEFAULT now() NOT NULL,
    last_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trucking_rate_gap_count_check CHECK ((count >= 1)),
    CONSTRAINT trucking_rate_gap_scope_check CHECK ((scope = ANY (ARRAY['LTL'::text, 'FTL'::text, 'LINEHAUL'::text]))),
    CONSTRAINT trucking_rate_gap_side_check CHECK ((side = ANY (ARRAY['SELL'::text, 'BUY'::text, 'INTERNAL'::text])))
);

CREATE TABLE public.trucking_ref_counter (
    company_id uuid NOT NULL,
    sequence text NOT NULL,
    year integer NOT NULL,
    last integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trucking_ref_counter_sequence_check CHECK ((sequence = ANY (ARRAY['TCZ'::text, 'LCZ'::text, 'ICZ'::text])))
);

CREATE TABLE public.trucking_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    service_levels jsonb NOT NULL,
    vehicle_types jsonb NOT NULL,
    factors jsonb NOT NULL,
    margin_floor jsonb NOT NULL,
    transport_order jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    hub jsonb DEFAULT '{"city": "", "name": "", "street": "", "country": "CZ", "postcode": ""}'::jsonb NOT NULL,
    waiting_free_time jsonb DEFAULT '{"ftlMinutes": 120, "ltlMinutes": 30}'::jsonb NOT NULL,
    adr_safety_adviser jsonb DEFAULT '{"name": "", "email": "", "phone": ""}'::jsonb NOT NULL,
    carrier_conditions jsonb DEFAULT '{"text": "", "savedAt": null, "savedBy": "", "version": 0}'::jsonb NOT NULL,
    retention_run jsonb
);

CREATE TABLE public.trucking_switch (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    mode text DEFAULT 'off'::text NOT NULL,
    cutover_day text DEFAULT ''::text NOT NULL,
    pilot_user_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by text DEFAULT ''::text NOT NULL,
    events jsonb DEFAULT '[]'::jsonb NOT NULL,
    finance_user_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT trucking_switch_mode_check CHECK ((mode = ANY (ARRAY['off'::text, 'on'::text])))
);

CREATE TABLE public.trucking_tariff (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    side text NOT NULL,
    scope text NOT NULL,
    mode text DEFAULT 'MATRIX'::text NOT NULL,
    name text NOT NULL,
    owner_customer_id uuid,
    currency text DEFAULT 'CZK'::text NOT NULL,
    zone_by text DEFAULT 'DESTINATION'::text NOT NULL,
    discount_percent numeric(7,3),
    CONSTRAINT trucking_tariff_currency_check CHECK ((currency = ANY (ARRAY['CZK'::text, 'EUR'::text]))),
    CONSTRAINT trucking_tariff_mode_check CHECK ((((mode = 'MATRIX'::text) AND (discount_percent IS NULL)) OR ((mode = 'DISCOUNT'::text) AND (side = 'SELL'::text) AND (owner_customer_id IS NOT NULL) AND (discount_percent IS NOT NULL) AND (discount_percent > ('-100'::integer)::numeric) AND (discount_percent < (100)::numeric)))),
    CONSTRAINT trucking_tariff_owner_check CHECK ((((side = 'BUY'::text) AND (owner_customer_id IS NOT NULL)) OR (side = 'SELL'::text) OR ((side = 'INTERNAL'::text) AND (owner_customer_id IS NULL)))),
    CONSTRAINT trucking_tariff_scope_check CHECK ((scope = ANY (ARRAY['LTL'::text, 'FTL'::text, 'LINEHAUL'::text]))),
    CONSTRAINT trucking_tariff_side_check CHECK ((side = ANY (ARRAY['BUY'::text, 'SELL'::text, 'INTERNAL'::text]))),
    CONSTRAINT trucking_tariff_zone_by_check CHECK ((zone_by = ANY (ARRAY['DESTINATION'::text, 'ORIGIN'::text])))
);

CREATE TABLE public.trucking_tariff_version (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    tariff_id uuid NOT NULL,
    version_no integer NOT NULL,
    valid_from date NOT NULL,
    valid_to date,
    input jsonb NOT NULL,
    findings jsonb DEFAULT '[]'::jsonb NOT NULL,
    service_levels jsonb DEFAULT '[]'::jsonb NOT NULL,
    zone_count integer DEFAULT 0 NOT NULL,
    warning_count integer DEFAULT 0 NOT NULL,
    error_count integer DEFAULT 0 NOT NULL,
    created_by_user_id uuid,
    created_by text,
    activated_at timestamp with time zone,
    activated_by text,
    superseded_at timestamp with time zone,
    parse_findings jsonb DEFAULT '[]'::jsonb NOT NULL,
    source_file_name text,
    source_sha256 text,
    source_key text,
    CONSTRAINT trucking_tariff_version_superseded_check CHECK (((superseded_at IS NULL) OR (activated_at IS NOT NULL))),
    CONSTRAINT trucking_tariff_version_validity_check CHECK (((valid_to IS NULL) OR (valid_to >= valid_from)))
);

CREATE TABLE public.trucking_trip (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    ref text NOT NULL,
    kind text DEFAULT 'FTL'::text NOT NULL,
    status text DEFAULT 'DRAFT'::text NOT NULL,
    haulier_customer_id uuid NOT NULL,
    haulier_name text DEFAULT ''::text NOT NULL,
    suggested_haulier_id uuid,
    vehicle_type_code text,
    tractor_plate text DEFAULT ''::text NOT NULL,
    trailer_plate text DEFAULT ''::text NOT NULL,
    driver_name text DEFAULT ''::text NOT NULL,
    driver_phone text DEFAULT ''::text NOT NULL,
    planned_pickup_date date NOT NULL,
    buy jsonb,
    buy_czk numeric(14,2),
    buy_candidates jsonb DEFAULT '[]'::jsonb NOT NULL,
    order_sent_at timestamp with time zone,
    order_sent_by text,
    order_sent_by_user_id uuid,
    order_sent_by_role text,
    order_recorded_only boolean DEFAULT false NOT NULL,
    order_to jsonb DEFAULT '[]'::jsonb NOT NULL,
    pin_printed boolean DEFAULT false NOT NULL,
    our_company_name text DEFAULT ''::text NOT NULL,
    confirmed_at timestamp with time zone,
    confirmed_via text,
    confirmed_by text,
    rejected_at timestamp with time zone,
    reject_reason text,
    cancelled_at timestamp with time zone,
    cancelled_by text,
    cancel_reason text,
    created_by_user_id uuid,
    version integer DEFAULT 1 NOT NULL,
    stop_order jsonb DEFAULT '[]'::jsonb NOT NULL,
    departed_at timestamp with time zone,
    departed_by text,
    arrived_at timestamp with time zone,
    arrived_by text,
    cost_jobs jsonb DEFAULT '[]'::jsonb NOT NULL,
    warehouse_jobs jsonb DEFAULT '[]'::jsonb NOT NULL,
    buy_repriced_at timestamp with time zone,
    buy_repriced_by text,
    cancel_cause text,
    order_changed_at timestamp with time zone,
    order_changes jsonb DEFAULT '[]'::jsonb NOT NULL,
    order_copies jsonb DEFAULT '[]'::jsonb NOT NULL,
    cover_release jsonb,
    conditions_accepted jsonb,
    personal_data_cleared_at timestamp with time zone,
    charges jsonb,
    cancelled_consignment_id uuid,
    extras jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT trucking_trip_cancel_cause_check CHECK (((cancel_cause IS NULL) OR (cancel_cause = ANY (ARRAY['HAULIER'::text, 'CUSTOMER'::text, 'OURS'::text, 'OTHER'::text])))),
    CONSTRAINT trucking_trip_confirmed_via_check CHECK (((confirmed_via IS NULL) OR (confirmed_via = ANY (ARRAY['LINK'::text, 'USER'::text])))),
    CONSTRAINT trucking_trip_kind_check CHECK ((kind = ANY (ARRAY['FTL'::text, 'PICKUP_RUN'::text, 'LINEHAUL'::text, 'DELIVERY_RUN'::text]))),
    CONSTRAINT trucking_trip_ref_check CHECK ((ref ~ '^LCZ[0-9]{10}$'::text)),
    CONSTRAINT trucking_trip_status_check CHECK ((status = ANY (ARRAY['DRAFT'::text, 'ORDERED'::text, 'CONFIRMED'::text, 'IN_TRANSIT'::text, 'DONE'::text, 'CANCELLED'::text])))
);

INSERT INTO public.trucking_payment_tracking (id, since) VALUES
	(1, '2026-12-07 15:11:31.658144+00');

ALTER TABLE ONLY public.trucking_bell_seen
    ADD CONSTRAINT trucking_bell_seen_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_consignment
    ADD CONSTRAINT trucking_consignment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_dispatcher_contact
    ADD CONSTRAINT trucking_dispatcher_contact_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_document
    ADD CONSTRAINT trucking_document_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_event
    ADD CONSTRAINT trucking_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_exception
    ADD CONSTRAINT trucking_exception_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_fuel_index
    ADD CONSTRAINT trucking_fuel_index_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_gate_event
    ADD CONSTRAINT trucking_gate_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_haulier_invoice_line
    ADD CONSTRAINT trucking_haulier_invoice_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_haulier_invoice
    ADD CONSTRAINT trucking_haulier_invoice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_haulier_link
    ADD CONSTRAINT trucking_haulier_link_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_haulier_profile
    ADD CONSTRAINT trucking_haulier_profile_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_internal_charge
    ADD CONSTRAINT trucking_internal_charge_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_internal_month
    ADD CONSTRAINT trucking_internal_month_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_internal_statement
    ADD CONSTRAINT trucking_internal_statement_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_leg
    ADD CONSTRAINT trucking_leg_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_outbox
    ADD CONSTRAINT trucking_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_payment_tracking
    ADD CONSTRAINT trucking_payment_tracking_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_pohoda_export
    ADD CONSTRAINT trucking_pohoda_export_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_portal_login_throttle
    ADD CONSTRAINT trucking_portal_login_throttle_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.trucking_portal_session
    ADD CONSTRAINT trucking_portal_session_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_portal_token
    ADD CONSTRAINT trucking_portal_token_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_portal_user
    ADD CONSTRAINT trucking_portal_user_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_preferred_lane
    ADD CONSTRAINT trucking_preferred_lane_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_rate_gap
    ADD CONSTRAINT trucking_rate_gap_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_ref_counter
    ADD CONSTRAINT trucking_ref_counter_company_id_sequence_year_pk PRIMARY KEY (company_id, sequence, year);

ALTER TABLE ONLY public.trucking_settings
    ADD CONSTRAINT trucking_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_switch
    ADD CONSTRAINT trucking_switch_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_tariff
    ADD CONSTRAINT trucking_tariff_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_tariff_version
    ADD CONSTRAINT trucking_tariff_version_no_overlap EXCLUDE USING gist (tariff_id WITH =, daterange(valid_from, valid_to, '[]'::text) WITH &&) WHERE (((deleted_at IS NULL) AND (activated_at IS NOT NULL) AND (superseded_at IS NULL)));

ALTER TABLE ONLY public.trucking_tariff_version
    ADD CONSTRAINT trucking_tariff_version_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trucking_trip
    ADD CONSTRAINT trucking_trip_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX trucking_bell_seen_unique ON public.trucking_bell_seen USING btree (company_id, user_id, trip_id, kind);

CREATE INDEX trucking_consignment_company_id_idx ON public.trucking_consignment USING btree (company_id, created_at);

CREATE INDEX trucking_consignment_customer_idx ON public.trucking_consignment USING btree (company_id, customer_id);

CREATE UNIQUE INDEX trucking_consignment_quote_unique ON public.trucking_consignment USING btree (company_id, regexp_replace(quote_number, '^QCZ(RAIL|ROAD|AIR|FCL|LCL|BB)([0-9]{8})'::text, 'QCZ\2'::text)) WHERE ((quote_number IS NOT NULL) AND (cancelled_at IS NULL) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX trucking_consignment_ref_unique ON public.trucking_consignment USING btree (company_id, ref);

CREATE INDEX trucking_consignment_shipment_idx ON public.trucking_consignment USING btree (company_id, shipment_id);

CREATE INDEX trucking_consignment_status_idx ON public.trucking_consignment USING btree (company_id, status, pickup_date);

CREATE INDEX trucking_consignment_trip_idx ON public.trucking_consignment USING btree (trip_id);

CREATE UNIQUE INDEX trucking_dispatcher_contact_unique ON public.trucking_dispatcher_contact USING btree (company_id, user_id);

CREATE INDEX trucking_document_company_id_idx ON public.trucking_document USING btree (company_id, created_at);

CREATE INDEX trucking_document_consignment_idx ON public.trucking_document USING btree (consignment_id);

CREATE INDEX trucking_event_company_id_idx ON public.trucking_event USING btree (company_id);

CREATE INDEX trucking_event_consignment_idx ON public.trucking_event USING btree (consignment_id, at DESC NULLS LAST);

CREATE INDEX trucking_event_customer_idx ON public.trucking_event USING btree (company_id, customer_id, at DESC NULLS LAST);

CREATE INDEX trucking_event_trip_idx ON public.trucking_event USING btree (trip_id, at DESC NULLS LAST);

CREATE INDEX trucking_exception_claim_idx ON public.trucking_exception USING btree (company_id, claim_target_id) WHERE (claim_target_id IS NOT NULL);

CREATE INDEX trucking_exception_company_id_idx ON public.trucking_exception USING btree (company_id, created_at);

CREATE INDEX trucking_exception_consignment_idx ON public.trucking_exception USING btree (consignment_id);

CREATE INDEX trucking_exception_open_idx ON public.trucking_exception USING btree (company_id, consignment_id) WHERE ((closed_at IS NULL) AND (deleted_at IS NULL));

CREATE INDEX trucking_fuel_index_company_id_idx ON public.trucking_fuel_index USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_fuel_index_month_unique ON public.trucking_fuel_index USING btree (company_id, month);

CREATE INDEX trucking_gate_event_company_id_idx ON public.trucking_gate_event USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_gate_event_unique ON public.trucking_gate_event USING btree (company_id, position_id, kind, at);

CREATE INDEX trucking_haulier_invoice_company_id_idx ON public.trucking_haulier_invoice USING btree (company_id, created_at);

CREATE INDEX trucking_haulier_invoice_credits_idx ON public.trucking_haulier_invoice USING btree (company_id, credits_invoice_id) WHERE (credits_invoice_id IS NOT NULL);

CREATE INDEX trucking_haulier_invoice_haulier_idx ON public.trucking_haulier_invoice USING btree (company_id, haulier_customer_id, issue_date);

CREATE INDEX trucking_haulier_invoice_line_company_id_idx ON public.trucking_haulier_invoice_line USING btree (company_id, created_at);

CREATE INDEX trucking_haulier_invoice_line_invoice_idx ON public.trucking_haulier_invoice_line USING btree (invoice_id);

CREATE UNIQUE INDEX trucking_haulier_invoice_line_target_unique ON public.trucking_haulier_invoice_line USING btree (company_id, target_kind, target_id) WHERE ((deleted_at IS NULL) AND live AND (NOT credit));

CREATE UNIQUE INDEX trucking_haulier_invoice_number_unique ON public.trucking_haulier_invoice USING btree (company_id, haulier_customer_id, invoice_number_key) WHERE ((deleted_at IS NULL) AND (status <> 'REJECTED'::text));

CREATE INDEX trucking_haulier_invoice_status_idx ON public.trucking_haulier_invoice USING btree (company_id, status);

CREATE INDEX trucking_haulier_link_company_id_idx ON public.trucking_haulier_link USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_haulier_link_one_live ON public.trucking_haulier_link USING btree (trip_id) WHERE ((revoked_at IS NULL) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX trucking_haulier_link_token_unique ON public.trucking_haulier_link USING btree (token_hash);

CREATE INDEX trucking_haulier_link_trip_idx ON public.trucking_haulier_link USING btree (trip_id);

CREATE INDEX trucking_haulier_profile_company_id_idx ON public.trucking_haulier_profile USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_haulier_profile_customer_unique ON public.trucking_haulier_profile USING btree (company_id, customer_id) WHERE (deleted_at IS NULL);

CREATE INDEX trucking_internal_charge_company_id_idx ON public.trucking_internal_charge USING btree (company_id, created_at);

CREATE INDEX trucking_internal_charge_consignment_idx ON public.trucking_internal_charge USING btree (company_id, consignment_id);

CREATE INDEX trucking_internal_charge_month_idx ON public.trucking_internal_charge USING btree (company_id, month, department);

CREATE UNIQUE INDEX trucking_internal_charge_reverses_unique ON public.trucking_internal_charge USING btree (reverses_id) WHERE (reverses_id IS NOT NULL);

CREATE INDEX trucking_internal_month_company_id_idx ON public.trucking_internal_month USING btree (company_id);

CREATE UNIQUE INDEX trucking_internal_month_unique ON public.trucking_internal_month USING btree (company_id, month);

CREATE INDEX trucking_internal_statement_company_id_idx ON public.trucking_internal_statement USING btree (company_id);

CREATE UNIQUE INDEX trucking_internal_statement_month_unique ON public.trucking_internal_statement USING btree (company_id, month, department);

CREATE UNIQUE INDEX trucking_internal_statement_number_unique ON public.trucking_internal_statement USING btree (company_id, number);

CREATE INDEX trucking_leg_company_id_idx ON public.trucking_leg USING btree (company_id, created_at);

CREATE INDEX trucking_leg_consignment_idx ON public.trucking_leg USING btree (consignment_id);

CREATE UNIQUE INDEX trucking_leg_live_unique ON public.trucking_leg USING btree (consignment_id, seq) WHERE (deleted_at IS NULL);

CREATE INDEX trucking_leg_trip_idx ON public.trucking_leg USING btree (trip_id);

CREATE INDEX trucking_outbox_company_id_idx ON public.trucking_outbox USING btree (company_id, created_at);

CREATE INDEX trucking_outbox_consignment_idx ON public.trucking_outbox USING btree (consignment_id);

CREATE INDEX trucking_outbox_due_idx ON public.trucking_outbox USING btree (next_attempt_at) WHERE (status = 'pending'::text);

CREATE INDEX trucking_outbox_shipment_idx ON public.trucking_outbox USING btree (shipment_id, created_at) WHERE (status = 'pending'::text);

CREATE INDEX trucking_pohoda_export_company_id_idx ON public.trucking_pohoda_export USING btree (company_id, created_at);

CREATE INDEX trucking_portal_login_throttle_updated_idx ON public.trucking_portal_login_throttle USING btree (updated_at);

CREATE INDEX trucking_portal_session_company_id_idx ON public.trucking_portal_session USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_portal_session_token_unique ON public.trucking_portal_session USING btree (token_hash);

CREATE INDEX trucking_portal_session_user_idx ON public.trucking_portal_session USING btree (user_id);

CREATE INDEX trucking_portal_token_company_id_idx ON public.trucking_portal_token USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_portal_token_hash_unique ON public.trucking_portal_token USING btree (token_hash);

CREATE INDEX trucking_portal_token_user_idx ON public.trucking_portal_token USING btree (user_id);

CREATE INDEX trucking_portal_user_company_id_idx ON public.trucking_portal_user USING btree (company_id, created_at);

CREATE INDEX trucking_portal_user_email_idx ON public.trucking_portal_user USING btree (email);

CREATE UNIQUE INDEX trucking_portal_user_email_unique ON public.trucking_portal_user USING btree (company_id, email) WHERE (deleted_at IS NULL);

CREATE INDEX trucking_portal_user_haulier_idx ON public.trucking_portal_user USING btree (company_id, haulier_customer_id);

CREATE INDEX trucking_preferred_lane_company_id_idx ON public.trucking_preferred_lane USING btree (company_id, created_at);

CREATE INDEX trucking_preferred_lane_profile_idx ON public.trucking_preferred_lane USING btree (profile_id);

CREATE INDEX trucking_rate_gap_company_id_idx ON public.trucking_rate_gap USING btree (company_id);

CREATE INDEX trucking_rate_gap_last_idx ON public.trucking_rate_gap USING btree (company_id, last_at);

CREATE UNIQUE INDEX trucking_rate_gap_unique ON public.trucking_rate_gap USING btree (company_id, side, scope, service_level, postcode, reason);

CREATE INDEX trucking_settings_company_id_idx ON public.trucking_settings USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_settings_company_unique ON public.trucking_settings USING btree (company_id) WHERE (deleted_at IS NULL);

CREATE INDEX trucking_switch_company_id_idx ON public.trucking_switch USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_switch_company_unique ON public.trucking_switch USING btree (company_id) WHERE (deleted_at IS NULL);

CREATE INDEX trucking_tariff_company_id_idx ON public.trucking_tariff USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_tariff_no_owner_unique ON public.trucking_tariff USING btree (company_id, side, scope) WHERE ((deleted_at IS NULL) AND (owner_customer_id IS NULL));

CREATE UNIQUE INDEX trucking_tariff_owner_unique ON public.trucking_tariff USING btree (company_id, side, scope, owner_customer_id) WHERE ((deleted_at IS NULL) AND (owner_customer_id IS NOT NULL));

CREATE INDEX trucking_tariff_version_company_id_idx ON public.trucking_tariff_version USING btree (company_id, created_at);

CREATE UNIQUE INDEX trucking_tariff_version_no_unique ON public.trucking_tariff_version USING btree (tariff_id, version_no);

CREATE INDEX trucking_tariff_version_tariff_idx ON public.trucking_tariff_version USING btree (tariff_id);

CREATE INDEX trucking_trip_company_id_idx ON public.trucking_trip USING btree (company_id, created_at);

CREATE INDEX trucking_trip_haulier_idx ON public.trucking_trip USING btree (company_id, haulier_customer_id);

CREATE UNIQUE INDEX trucking_trip_ref_unique ON public.trucking_trip USING btree (company_id, ref);

CREATE INDEX trucking_trip_status_idx ON public.trucking_trip USING btree (company_id, status, planned_pickup_date);

CREATE TRIGGER trucking_event_guard BEFORE DELETE OR UPDATE ON public.trucking_event FOR EACH ROW EXECUTE FUNCTION public.trucking_event_guard();

CREATE TRIGGER trucking_internal_charge_closed_month BEFORE INSERT ON public.trucking_internal_charge FOR EACH ROW EXECUTE FUNCTION public.trucking_internal_charge_open_month();

CREATE TRIGGER trucking_internal_charge_no_update BEFORE DELETE OR UPDATE ON public.trucking_internal_charge FOR EACH ROW EXECUTE FUNCTION public.trucking_internal_charge_append_only();

CREATE TRIGGER trucking_internal_month_immutable BEFORE DELETE OR UPDATE ON public.trucking_internal_month FOR EACH ROW EXECUTE FUNCTION public.trucking_internal_closed_immutable();

CREATE TRIGGER trucking_internal_statement_immutable BEFORE DELETE OR UPDATE ON public.trucking_internal_statement FOR EACH ROW EXECUTE FUNCTION public.trucking_internal_closed_immutable();

ALTER TABLE ONLY public.trucking_consignment
    ADD CONSTRAINT trucking_consignment_trip_fk FOREIGN KEY (trip_id) REFERENCES public.trucking_trip(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_document
    ADD CONSTRAINT trucking_document_consignment_fk FOREIGN KEY (consignment_id) REFERENCES public.trucking_consignment(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_exception
    ADD CONSTRAINT trucking_exception_consignment_fk FOREIGN KEY (consignment_id) REFERENCES public.trucking_consignment(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_exception
    ADD CONSTRAINT trucking_exception_leg_fk FOREIGN KEY (leg_id) REFERENCES public.trucking_leg(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_haulier_invoice
    ADD CONSTRAINT trucking_haulier_invoice_credits_fk FOREIGN KEY (credits_invoice_id) REFERENCES public.trucking_haulier_invoice(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_haulier_invoice_line
    ADD CONSTRAINT trucking_haulier_invoice_line_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.trucking_haulier_invoice(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_haulier_link
    ADD CONSTRAINT trucking_haulier_link_trip_fk FOREIGN KEY (trip_id) REFERENCES public.trucking_trip(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_internal_charge
    ADD CONSTRAINT trucking_internal_charge_consignment_fk FOREIGN KEY (consignment_id) REFERENCES public.trucking_consignment(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_internal_charge
    ADD CONSTRAINT trucking_internal_charge_exception_fk FOREIGN KEY (exception_id) REFERENCES public.trucking_exception(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_internal_charge
    ADD CONSTRAINT trucking_internal_charge_reverses_fk FOREIGN KEY (reverses_id) REFERENCES public.trucking_internal_charge(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_internal_charge
    ADD CONSTRAINT trucking_internal_charge_tariff_version_fk FOREIGN KEY (tariff_version_id) REFERENCES public.trucking_tariff_version(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_leg
    ADD CONSTRAINT trucking_leg_consignment_fk FOREIGN KEY (consignment_id) REFERENCES public.trucking_consignment(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_leg
    ADD CONSTRAINT trucking_leg_trip_fk FOREIGN KEY (trip_id) REFERENCES public.trucking_trip(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_portal_session
    ADD CONSTRAINT trucking_portal_session_user_fk FOREIGN KEY (user_id) REFERENCES public.trucking_portal_user(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_portal_token
    ADD CONSTRAINT trucking_portal_token_user_fk FOREIGN KEY (user_id) REFERENCES public.trucking_portal_user(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_preferred_lane
    ADD CONSTRAINT trucking_preferred_lane_profile_fk FOREIGN KEY (profile_id) REFERENCES public.trucking_haulier_profile(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.trucking_tariff_version
    ADD CONSTRAINT trucking_tariff_version_tariff_fk FOREIGN KEY (tariff_id) REFERENCES public.trucking_tariff(id) ON DELETE RESTRICT;
