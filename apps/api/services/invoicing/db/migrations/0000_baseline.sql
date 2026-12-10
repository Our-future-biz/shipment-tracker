-- Baseline of the invoicing database (December 2026). One file instead of the 45 migrations that
-- built it (0000-0044; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE FUNCTION public.invoice_cost_real_cost_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.real_amount IS NULL THEN
    NEW.real_cost_at := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    NEW.real_cost_at := coalesce(NEW.real_cost_at, now());
  ELSIF OLD.real_amount IS NULL THEN
    NEW.real_cost_at := now();
  ELSE
    NEW.real_cost_at := OLD.real_cost_at;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.invoice_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Issued invoice % cannot be deleted - issue a credit note instead', OLD.number;
  END IF;
  IF (to_jsonb(NEW) - 'status' - 'pdf_key' - 'pdf_sha256' - 'updated_at')
     IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'pdf_key' - 'pdf_sha256' - 'updated_at') THEN
    RAISE EXCEPTION 'Issued invoice % cannot be changed - issue a credit note instead', OLD.number;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'issued' AND NEW.status = 'credited')
     AND NOT (OLD.status = 'issued' AND NEW.status = 'cancelled' AND OLD.kind = 'invoice') THEN
    RAISE EXCEPTION 'Invoice % cannot change status from % to %', OLD.number, OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.invoice_line_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Lines of an issued invoice cannot be changed or deleted';
END;
$$;

CREATE TABLE public.accounting_export (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    system text DEFAULT 'pohoda'::text NOT NULL,
    from_date date NOT NULL,
    to_date date NOT NULL,
    documents integer DEFAULT 0 NOT NULL,
    file_name text NOT NULL,
    file_sha256 text NOT NULL,
    created_by_user_id uuid,
    created_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT accounting_export_system_check CHECK ((system = 'pohoda'::text))
);

CREATE TABLE public.accounting_export_document (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    export_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    system text DEFAULT 'pohoda'::text NOT NULL
);

CREATE TABLE public.bank_statement (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    file_name text NOT NULL,
    file_sha256 text NOT NULL,
    format text DEFAULT 'camt.053'::text NOT NULL,
    statement_ref text DEFAULT ''::text NOT NULL,
    account_iban text DEFAULT ''::text NOT NULL,
    currency text DEFAULT ''::text NOT NULL,
    from_date date,
    to_date date,
    entries integer DEFAULT 0 NOT NULL,
    imported_by_user_id uuid,
    imported_by text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.bank_statement_entry (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    statement_id uuid NOT NULL,
    entry_key text NOT NULL,
    booking_date date,
    value_date date,
    amount numeric(14,2) NOT NULL,
    currency text NOT NULL,
    credit boolean NOT NULL,
    variable_symbol text DEFAULT ''::text NOT NULL,
    constant_symbol text DEFAULT ''::text NOT NULL,
    specific_symbol text DEFAULT ''::text NOT NULL,
    end_to_end_id text DEFAULT ''::text NOT NULL,
    counterparty_name text DEFAULT ''::text NOT NULL,
    counterparty_account text DEFAULT ''::text NOT NULL,
    message text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    candidates jsonb DEFAULT '[]'::jsonb NOT NULL,
    allocations jsonb DEFAULT '[]'::jsonb NOT NULL,
    decided_at timestamp with time zone,
    decided_by_user_id uuid,
    decided_by text DEFAULT ''::text NOT NULL,
    decision_reason text DEFAULT ''::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT bank_statement_entry_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'no_match'::text, 'confirmed'::text, 'ignored'::text, 'not_incoming'::text])))
);

CREATE TABLE public.billing_override (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    row_key text NOT NULL,
    billing_amount numeric(14,2),
    company_id uuid NOT NULL
);

CREATE TABLE public.billing_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    billing_currency text DEFAULT 'CZK'::text NOT NULL,
    roe numeric(14,6) DEFAULT '1'::numeric NOT NULL,
    quote_ref text DEFAULT ''::text NOT NULL,
    company_id uuid NOT NULL
);

CREATE TABLE public.credit_note_request (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    job_number text DEFAULT ''::text NOT NULL,
    invoice_id uuid NOT NULL,
    invoice_number text NOT NULL,
    customer_name text DEFAULT ''::text NOT NULL,
    currency text NOT NULL,
    lines jsonb NOT NULL,
    net numeric(14,2) NOT NULL,
    vat numeric(14,2) NOT NULL,
    gross numeric(14,2) NOT NULL,
    invoice_gross numeric(14,2) NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_by_id uuid NOT NULL,
    requested_by_name text DEFAULT ''::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by_id uuid,
    decided_by_name text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    comment text DEFAULT ''::text NOT NULL,
    self_decision boolean DEFAULT false NOT NULL,
    answer_seen_at timestamp with time zone,
    credit_note_id uuid,
    credit_note_number text DEFAULT ''::text NOT NULL,
    owed_when_asked jsonb,
    CONSTRAINT credit_note_request_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])))
);

CREATE TABLE public.customs_invoice (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    issued_invoice_number text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.customs_invoice_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    currency text DEFAULT 'CZK'::text NOT NULL,
    value numeric(14,2),
    sort_order integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.exchange_rate (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    week text NOT NULL,
    valid_from date NOT NULL,
    valid_to date NOT NULL,
    rate_eur numeric(14,4),
    rate_usd numeric(14,4),
    note text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.generated_invoice (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    invoice_number text NOT NULL,
    invoice_type text NOT NULL,
    billing_currency text NOT NULL,
    total_amount numeric(14,2) NOT NULL,
    company_id uuid NOT NULL,
    CONSTRAINT generated_invoice_invoice_type_check CHECK ((invoice_type = ANY (ARRAY['breakdown'::text, 'total'::text])))
);

CREATE TABLE public.invoice (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    kind text DEFAULT 'invoice'::text NOT NULL,
    status text DEFAULT 'issued'::text NOT NULL,
    number text NOT NULL,
    corrects_invoice_id uuid,
    credit_reason text DEFAULT ''::text NOT NULL,
    customer_id uuid NOT NULL,
    issue_date date NOT NULL,
    duzp date NOT NULL,
    due_date date NOT NULL,
    currency text NOT NULL,
    fx_rate numeric(14,6) NOT NULL,
    fx_week text DEFAULT ''::text NOT NULL,
    net numeric(14,2) NOT NULL,
    vat numeric(14,2) NOT NULL,
    gross numeric(14,2) NOT NULL,
    net_czk numeric(14,2) NOT NULL,
    vat_czk numeric(14,2) NOT NULL,
    gross_czk numeric(14,2) NOT NULL,
    vat_summary jsonb NOT NULL,
    supplier jsonb NOT NULL,
    customer jsonb NOT NULL,
    shipment jsonb NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    issued_by uuid NOT NULL,
    idempotency_key text,
    pdf_key text DEFAULT ''::text NOT NULL,
    pdf_sha256 text DEFAULT ''::text NOT NULL,
    fx_fixing_date date,
    fx_source text DEFAULT ''::text NOT NULL,
    roe_pct numeric(6,3),
    CONSTRAINT invoice_credit_note_link_check CHECK (((kind = 'credit_note'::text) = (corrects_invoice_id IS NOT NULL))),
    CONSTRAINT invoice_kind_check CHECK ((kind = ANY (ARRAY['invoice'::text, 'credit_note'::text]))),
    CONSTRAINT invoice_status_check CHECK ((status = ANY (ARRAY['issued'::text, 'credited'::text, 'cancelled'::text])))
);

CREATE TABLE public.invoice_additional_charge (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    invoice_number text DEFAULT ''::text NOT NULL,
    vendor text DEFAULT ''::text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    est_amount numeric(14,2),
    est_currency text DEFAULT 'CZK'::text NOT NULL,
    real_amount numeric(14,2),
    real_currency text DEFAULT 'CZK'::text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    company_id uuid NOT NULL
);

CREATE TABLE public.invoice_change_request (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    job_number text DEFAULT ''::text NOT NULL,
    invoice_id uuid NOT NULL,
    invoice_number text NOT NULL,
    customer_name text DEFAULT ''::text NOT NULL,
    currency text NOT NULL,
    gross numeric(14,2) NOT NULL,
    issue_date date NOT NULL,
    fixes jsonb NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_by_id uuid NOT NULL,
    requested_by_name text DEFAULT ''::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by_id uuid,
    decided_by_name text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    comment text DEFAULT ''::text NOT NULL,
    self_decision boolean DEFAULT false NOT NULL,
    answer_seen_at timestamp with time zone,
    CONSTRAINT invoice_change_request_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text, 'expired'::text])))
);

CREATE TABLE public.invoice_cost (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    shipment_id uuid NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    est_amount numeric(14,2),
    est_currency text DEFAULT 'CZK'::text NOT NULL,
    real_amount numeric(14,2),
    real_currency text DEFAULT 'CZK'::text NOT NULL,
    invoice_number text DEFAULT ''::text NOT NULL,
    vendor text DEFAULT ''::text NOT NULL,
    company_id uuid NOT NULL,
    est_qty numeric(14,2),
    real_qty numeric(14,2),
    received boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    source_quote_number text DEFAULT ''::text NOT NULL,
    unit text DEFAULT ''::text NOT NULL,
    haulier_id uuid,
    source_trucking_ref text,
    source_master_job_ref text,
    supplier_customer_id uuid,
    received_at timestamp with time zone,
    paid_on date,
    paid_at timestamp with time zone,
    paid_by_user_id uuid,
    paid_by text,
    posted_from_lines boolean DEFAULT false NOT NULL,
    supplier_invoice_id uuid,
    real_cost_at timestamp with time zone,
    source_quote_trucking boolean,
    replaced_by_trucking_ref text,
    CONSTRAINT invoice_cost_paid_check CHECK (((paid_on IS NULL) OR received))
);

CREATE TABLE public.invoice_followup_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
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
    CONSTRAINT invoice_followup_outbox_kind_check CHECK ((kind = ANY (ARRAY['customer_invoice'::text, 'mark_credited'::text, 'status_after_issue'::text, 'status_after_credit'::text, 'receivable_state'::text]))),
    CONSTRAINT invoice_followup_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'cancelled'::text])))
);

CREATE TABLE public.invoice_line (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    seq integer NOT NULL,
    description text NOT NULL,
    qty numeric(14,2) NOT NULL,
    unit_price numeric(14,2) NOT NULL,
    unit_currency text NOT NULL,
    net numeric(14,2) NOT NULL,
    vat_code text NOT NULL,
    vat_rate numeric(5,2) NOT NULL,
    source_selling_cost_id uuid,
    fx_rate numeric(14,6),
    corrects_line_id uuid,
    CONSTRAINT invoice_line_vat_code_check CHECK ((vat_code = ANY (ARRAY['S21'::text, 'Z69'::text, 'RC'::text, 'OUT'::text, 'NP'::text])))
);

CREATE TABLE public.invoice_profile (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    company_name text DEFAULT ''::text NOT NULL,
    street text DEFAULT ''::text NOT NULL,
    city text DEFAULT ''::text NOT NULL,
    postal_code text DEFAULT ''::text NOT NULL,
    country text DEFAULT 'CZ'::text NOT NULL,
    ico text DEFAULT ''::text NOT NULL,
    dic text DEFAULT ''::text NOT NULL,
    vat_payer boolean DEFAULT true NOT NULL,
    register_entry text DEFAULT ''::text NOT NULL,
    email text DEFAULT ''::text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    web text DEFAULT ''::text NOT NULL,
    logo_data text DEFAULT ''::text NOT NULL,
    bank_accounts jsonb DEFAULT '[]'::jsonb NOT NULL,
    default_due_days integer DEFAULT 14 NOT NULL,
    footer_note text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.invoice_selling_cost (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    customer text DEFAULT ''::text NOT NULL,
    qty numeric(14,2),
    amount numeric(14,2),
    currency text DEFAULT 'CZK'::text NOT NULL,
    invoice boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    source_buy_id uuid,
    vat_code text,
    description text DEFAULT ''::text NOT NULL,
    source_quote_number text DEFAULT ''::text NOT NULL,
    source_trucking_ref text,
    source_master_job_ref text,
    amount_override_cost numeric(14,2),
    waived_at timestamp with time zone,
    source_credit_note_id uuid,
    source_warehouse_ref text,
    source_quote_trucking boolean,
    replaced_by_trucking_ref text,
    CONSTRAINT invoice_selling_cost_vat_code_check CHECK ((vat_code = ANY (ARRAY['S21'::text, 'Z69'::text, 'RC'::text, 'OUT'::text])))
);

CREATE TABLE public.master_job_cost (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    master_job_id uuid NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    vendor text DEFAULT ''::text NOT NULL,
    est_qty numeric(14,2),
    est_amount numeric(14,2),
    est_currency text DEFAULT 'CZK'::text NOT NULL,
    real_qty numeric(14,2),
    real_amount numeric(14,2),
    real_currency text DEFAULT 'CZK'::text NOT NULL,
    invoice_number text DEFAULT ''::text NOT NULL,
    received boolean DEFAULT false NOT NULL,
    split_method text DEFAULT 'wm'::text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    excluded_shipment_ids text[] DEFAULT '{}'::text[] NOT NULL,
    in_split boolean DEFAULT true NOT NULL,
    supplier_invoice_id uuid
);

CREATE TABLE public.receivable (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    paid_total numeric(14,2) DEFAULT '0'::numeric NOT NULL,
    last_paid_on date,
    promised_on date,
    disputed boolean DEFAULT false NOT NULL,
    disputed_reason text DEFAULT ''::text NOT NULL,
    reminder_level smallint DEFAULT 0 NOT NULL,
    last_reminded_on date,
    carried_checked boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT receivable_reminder_level_check CHECK (((reminder_level >= 0) AND (reminder_level <= 3)))
);

CREATE TABLE public.receivable_event (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    action text NOT NULL,
    from_status text DEFAULT ''::text NOT NULL,
    to_status text DEFAULT ''::text NOT NULL,
    by_user_id uuid,
    by text DEFAULT ''::text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE public.receivable_mail (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    kind text NOT NULL,
    invoice_id uuid,
    customer_id uuid NOT NULL,
    currency text DEFAULT ''::text NOT NULL,
    reminder_level smallint,
    recipient text DEFAULT ''::text NOT NULL,
    language text DEFAULT 'en'::text NOT NULL,
    status text NOT NULL,
    provider_id text DEFAULT ''::text NOT NULL,
    error text DEFAULT ''::text NOT NULL,
    automatic boolean DEFAULT false NOT NULL,
    by_user_id uuid,
    by text DEFAULT ''::text NOT NULL,
    idempotency_key text,
    CONSTRAINT receivable_mail_kind_check CHECK ((kind = ANY (ARRAY['reminder'::text, 'statement'::text]))),
    CONSTRAINT receivable_mail_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'failed'::text])))
);

CREATE TABLE public.receivable_note (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    kind text NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    promised_on date,
    reminder_level smallint,
    recipient text DEFAULT ''::text NOT NULL,
    by_user_id uuid,
    by text DEFAULT ''::text NOT NULL,
    CONSTRAINT receivable_note_kind_check CHECK ((kind = ANY (ARRAY['note'::text, 'promise'::text, 'dispute'::text, 'dispute_closed'::text, 'reminder'::text]))),
    CONSTRAINT receivable_note_reminder_check CHECK (((kind <> 'reminder'::text) OR ((reminder_level >= 1) AND (reminder_level <= 3))))
);

CREATE TABLE public.receivable_payment (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    kind text DEFAULT 'payment'::text NOT NULL,
    paid_on date,
    amount numeric(14,2) NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    by_user_id uuid,
    by text DEFAULT ''::text NOT NULL,
    idempotency_key text,
    taken_back_at timestamp with time zone,
    taken_back_by_user_id uuid,
    taken_back_by text DEFAULT ''::text NOT NULL,
    taken_back_reason text DEFAULT ''::text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    bank_ref text DEFAULT ''::text NOT NULL,
    confirmed_at timestamp with time zone,
    confirmed_by_user_id uuid,
    confirmed_by text DEFAULT ''::text NOT NULL,
    self_confirmed boolean DEFAULT false NOT NULL,
    taken_back_kind text,
    reversed_on date,
    CONSTRAINT receivable_payment_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT receivable_payment_confirmed_check CHECK (((kind = ANY (ARRAY['write_off'::text, 'bank_charge'::text])) OR (confirmed_at IS NOT NULL))),
    CONSTRAINT receivable_payment_kind_check CHECK ((kind = ANY (ARRAY['payment'::text, 'carried_over'::text, 'write_off'::text, 'bank_charge'::text]))),
    CONSTRAINT receivable_payment_paid_on_check CHECK (((paid_on IS NOT NULL) OR (kind = 'carried_over'::text))),
    CONSTRAINT receivable_payment_reason_check CHECK (((kind <> ALL (ARRAY['write_off'::text, 'bank_charge'::text])) OR (reason <> ''::text))),
    CONSTRAINT receivable_payment_taken_back_kind_check CHECK (((taken_back_kind IS NULL) OR ((taken_back_kind = 'mistake'::text) AND (reversed_on IS NULL)) OR ((taken_back_kind = 'reversed'::text) AND (reversed_on IS NOT NULL))))
);

CREATE TABLE public.receivable_seen (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    milestone text NOT NULL
);

CREATE TABLE public.receivable_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    auto_reminders boolean DEFAULT false NOT NULL,
    reminder1_days smallint DEFAULT 7 NOT NULL,
    reminder2_days smallint DEFAULT 21 NOT NULL,
    reply_to text DEFAULT ''::text NOT NULL,
    updated_by_user_id uuid,
    updated_by text DEFAULT ''::text NOT NULL,
    auto_reminders_since date,
    reminders_skipped_on date,
    reminders_skipped_since date,
    CONSTRAINT receivable_settings_days_check CHECK ((((reminder1_days >= 1) AND (reminder1_days <= 365)) AND (reminder2_days > reminder1_days) AND (reminder2_days <= 365)))
);

CREATE TABLE public.selling_amount_request (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    shipment_id uuid NOT NULL,
    job_number text DEFAULT ''::text NOT NULL,
    selling_cost_id uuid NOT NULL,
    category text DEFAULT ''::text NOT NULL,
    currency text NOT NULL,
    cost_amount numeric(14,2) NOT NULL,
    current_amount numeric(14,2),
    requested_amount numeric(14,2) NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_by_id uuid NOT NULL,
    requested_by_name text DEFAULT ''::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by_id uuid,
    decided_by_name text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    comment text DEFAULT ''::text NOT NULL,
    self_decision boolean DEFAULT false NOT NULL,
    answer_seen_at timestamp with time zone,
    kind text DEFAULT 'amount'::text NOT NULL,
    CONSTRAINT selling_amount_request_kind_check CHECK ((kind = ANY (ARRAY['amount'::text, 'remove'::text]))),
    CONSTRAINT selling_amount_request_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])))
);

CREATE TABLE public.supplier_invoice (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    supplier_key text NOT NULL,
    supplier_customer_id uuid,
    haulier_id uuid,
    vendor text DEFAULT ''::text NOT NULL,
    invoice_number text NOT NULL,
    number_key text NOT NULL,
    kind text DEFAULT 'invoice'::text NOT NULL,
    issue_date date,
    due_date date,
    received_at timestamp with time zone,
    currency text DEFAULT ''::text NOT NULL,
    total_net numeric(14,2),
    vat_amount numeric(14,2),
    total_gross numeric(14,2),
    status text DEFAULT 'booked'::text NOT NULL,
    decided_by_user_id uuid,
    decided_by text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    decision_reason text DEFAULT ''::text NOT NULL,
    self_decision boolean DEFAULT false NOT NULL,
    paid_on date,
    paid_at timestamp with time zone,
    paid_by_user_id uuid,
    paid_by text DEFAULT ''::text NOT NULL,
    source text DEFAULT 'typed'::text NOT NULL,
    document_shipment_id uuid,
    document_attachment_id uuid,
    document_name text DEFAULT ''::text NOT NULL,
    entered_by_user_id uuid,
    entered_by text DEFAULT ''::text NOT NULL,
    refused_lines jsonb DEFAULT '[]'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT supplier_invoice_kind_check CHECK ((kind = ANY (ARRAY['invoice'::text, 'credit_note'::text]))),
    CONSTRAINT supplier_invoice_paid_check CHECK (((paid_on IS NULL) OR (status = 'approved'::text))),
    CONSTRAINT supplier_invoice_refused_check CHECK (((status <> 'refused'::text) OR (decision_reason <> ''::text))),
    CONSTRAINT supplier_invoice_source_check CHECK ((source = ANY (ARRAY['reading'::text, 'typed'::text, 'master_job'::text, 'backfill'::text]))),
    CONSTRAINT supplier_invoice_status_check CHECK ((status = ANY (ARRAY['booked'::text, 'approved'::text, 'refused'::text])))
);

CREATE TABLE public.supplier_invoice_event (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    action text NOT NULL,
    from_status text DEFAULT ''::text NOT NULL,
    to_status text DEFAULT ''::text NOT NULL,
    by_user_id uuid,
    by text DEFAULT ''::text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE public.supplier_invoice_seen (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    invoice_id uuid NOT NULL
);

ALTER TABLE ONLY public.accounting_export_document
    ADD CONSTRAINT accounting_export_document_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.accounting_export
    ADD CONSTRAINT accounting_export_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.bank_statement_entry
    ADD CONSTRAINT bank_statement_entry_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.bank_statement
    ADD CONSTRAINT bank_statement_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.billing_override
    ADD CONSTRAINT billing_override_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.billing_settings
    ADD CONSTRAINT billing_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.credit_note_request
    ADD CONSTRAINT credit_note_request_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customs_invoice_line
    ADD CONSTRAINT customs_invoice_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customs_invoice
    ADD CONSTRAINT customs_invoice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.exchange_rate
    ADD CONSTRAINT exchange_rate_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.generated_invoice
    ADD CONSTRAINT generated_invoice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invoice_additional_charge
    ADD CONSTRAINT invoice_additional_charge_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invoice_change_request
    ADD CONSTRAINT invoice_change_request_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invoice_cost
    ADD CONSTRAINT invoice_cost_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invoice_followup_outbox
    ADD CONSTRAINT invoice_followup_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invoice_line
    ADD CONSTRAINT invoice_line_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invoice
    ADD CONSTRAINT invoice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invoice_profile
    ADD CONSTRAINT invoice_profile_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invoice_selling_cost
    ADD CONSTRAINT invoice_selling_cost_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.master_job_cost
    ADD CONSTRAINT master_job_cost_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.receivable_event
    ADD CONSTRAINT receivable_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.receivable_mail
    ADD CONSTRAINT receivable_mail_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.receivable_note
    ADD CONSTRAINT receivable_note_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.receivable_payment
    ADD CONSTRAINT receivable_payment_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.receivable
    ADD CONSTRAINT receivable_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.receivable_seen
    ADD CONSTRAINT receivable_seen_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.receivable_settings
    ADD CONSTRAINT receivable_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.selling_amount_request
    ADD CONSTRAINT selling_amount_request_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_invoice_event
    ADD CONSTRAINT supplier_invoice_event_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_invoice
    ADD CONSTRAINT supplier_invoice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.supplier_invoice_seen
    ADD CONSTRAINT supplier_invoice_seen_pkey PRIMARY KEY (id);

CREATE INDEX accounting_export_company_idx ON public.accounting_export USING btree (company_id, created_at);

CREATE INDEX accounting_export_document_export_idx ON public.accounting_export_document USING btree (export_id);

CREATE INDEX accounting_export_document_invoice_idx ON public.accounting_export_document USING btree (company_id, system, invoice_id);

CREATE INDEX bank_statement_company_idx ON public.bank_statement USING btree (company_id, created_at);

CREATE UNIQUE INDEX bank_statement_entry_key_unique ON public.bank_statement_entry USING btree (company_id, entry_key) WHERE (deleted_at IS NULL);

CREATE INDEX bank_statement_entry_open_idx ON public.bank_statement_entry USING btree (company_id, status) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['proposed'::text, 'no_match'::text])));

CREATE INDEX bank_statement_entry_statement_idx ON public.bank_statement_entry USING btree (statement_id, booking_date);

CREATE UNIQUE INDEX bank_statement_file_unique ON public.bank_statement USING btree (company_id, file_sha256) WHERE (deleted_at IS NULL);

CREATE INDEX billing_override_company_id_idx ON public.billing_override USING btree (company_id, created_at);

CREATE UNIQUE INDEX billing_override_company_shipment_row_unique ON public.billing_override USING btree (company_id, shipment_id, row_key);

CREATE INDEX billing_override_shipment_id_idx ON public.billing_override USING btree (shipment_id);

CREATE INDEX billing_settings_company_id_idx ON public.billing_settings USING btree (company_id, created_at);

CREATE UNIQUE INDEX billing_settings_company_shipment_unique ON public.billing_settings USING btree (company_id, shipment_id);

CREATE INDEX billing_settings_shipment_id_idx ON public.billing_settings USING btree (shipment_id);

CREATE INDEX credit_note_request_company_id_idx ON public.credit_note_request USING btree (company_id, created_at);

CREATE INDEX credit_note_request_company_shipment_idx ON public.credit_note_request USING btree (company_id, shipment_id);

CREATE INDEX credit_note_request_company_status_idx ON public.credit_note_request USING btree (company_id, status, requested_at);

CREATE UNIQUE INDEX credit_note_request_pending_unique ON public.credit_note_request USING btree (invoice_id) WHERE ((status = 'pending'::text) AND (deleted_at IS NULL));

CREATE INDEX customs_invoice_company_id_idx ON public.customs_invoice USING btree (company_id, created_at);

CREATE UNIQUE INDEX customs_invoice_company_shipment_unique ON public.customs_invoice USING btree (company_id, shipment_id);

CREATE INDEX customs_invoice_line_company_id_idx ON public.customs_invoice_line USING btree (company_id, created_at);

CREATE INDEX customs_invoice_line_shipment_id_idx ON public.customs_invoice_line USING btree (shipment_id);

CREATE INDEX customs_invoice_shipment_id_idx ON public.customs_invoice USING btree (shipment_id);

CREATE INDEX exchange_rate_company_id_idx ON public.exchange_rate USING btree (company_id, created_at);

CREATE UNIQUE INDEX exchange_rate_company_week_unique ON public.exchange_rate USING btree (company_id, week) WHERE (deleted_at IS NULL);

CREATE INDEX exchange_rate_valid_from_idx ON public.exchange_rate USING btree (valid_from);

CREATE INDEX generated_invoice_company_id_idx ON public.generated_invoice USING btree (company_id, created_at);

CREATE UNIQUE INDEX generated_invoice_company_number_unique ON public.generated_invoice USING btree (company_id, invoice_number);

CREATE INDEX generated_invoice_shipment_id_idx ON public.generated_invoice USING btree (shipment_id);

CREATE INDEX invoice_additional_charge_company_id_idx ON public.invoice_additional_charge USING btree (company_id, created_at);

CREATE INDEX invoice_additional_charge_shipment_id_idx ON public.invoice_additional_charge USING btree (shipment_id);

CREATE INDEX invoice_change_request_company_id_idx ON public.invoice_change_request USING btree (company_id, created_at);

CREATE INDEX invoice_change_request_company_shipment_idx ON public.invoice_change_request USING btree (company_id, shipment_id);

CREATE INDEX invoice_change_request_company_status_idx ON public.invoice_change_request USING btree (company_id, status, requested_at);

CREATE UNIQUE INDEX invoice_change_request_pending_unique ON public.invoice_change_request USING btree (invoice_id) WHERE ((status = 'pending'::text) AND (deleted_at IS NULL));

CREATE INDEX invoice_company_id_idx ON public.invoice USING btree (company_id, created_at);

CREATE UNIQUE INDEX invoice_company_idempotency_unique ON public.invoice USING btree (company_id, idempotency_key);

CREATE UNIQUE INDEX invoice_company_number_unique ON public.invoice USING btree (company_id, number);

CREATE INDEX invoice_corrects_invoice_id_idx ON public.invoice USING btree (corrects_invoice_id);

CREATE INDEX invoice_cost_company_id_idx ON public.invoice_cost USING btree (company_id, created_at);

CREATE INDEX invoice_cost_haulier_open_idx ON public.invoice_cost USING btree (company_id, haulier_id) WHERE ((deleted_at IS NULL) AND (paid_on IS NULL) AND (haulier_id IS NOT NULL) AND (source_trucking_ref IS NULL) AND (source_master_job_ref IS NULL));

CREATE INDEX invoice_cost_haulier_used_idx ON public.invoice_cost USING btree (company_id, haulier_id) WHERE ((deleted_at IS NULL) AND (haulier_id IS NOT NULL));

CREATE INDEX invoice_cost_master_job_ref_idx ON public.invoice_cost USING btree (company_id, source_master_job_ref) WHERE (source_master_job_ref IS NOT NULL);

CREATE INDEX invoice_cost_shipment_id_idx ON public.invoice_cost USING btree (shipment_id);

CREATE INDEX invoice_cost_supplier_invoice_idx ON public.invoice_cost USING btree (supplier_invoice_id) WHERE (supplier_invoice_id IS NOT NULL);

CREATE INDEX invoice_cost_supplier_open_idx ON public.invoice_cost USING btree (company_id, supplier_customer_id) WHERE ((deleted_at IS NULL) AND (paid_on IS NULL) AND (supplier_customer_id IS NOT NULL) AND (source_trucking_ref IS NULL) AND (source_master_job_ref IS NULL));

CREATE INDEX invoice_cost_supplier_used_idx ON public.invoice_cost USING btree (company_id, supplier_customer_id) WHERE ((deleted_at IS NULL) AND (supplier_customer_id IS NOT NULL));

CREATE INDEX invoice_cost_trucking_ref_idx ON public.invoice_cost USING btree (company_id, source_trucking_ref) WHERE (source_trucking_ref IS NOT NULL);

CREATE INDEX invoice_cost_unlinked_open_idx ON public.invoice_cost USING btree (company_id) WHERE ((deleted_at IS NULL) AND (paid_on IS NULL) AND (supplier_customer_id IS NULL) AND (haulier_id IS NULL) AND (source_trucking_ref IS NULL) AND (source_master_job_ref IS NULL));

CREATE INDEX invoice_customer_id_idx ON public.invoice USING btree (customer_id);

CREATE INDEX invoice_followup_outbox_company_id_idx ON public.invoice_followup_outbox USING btree (company_id, created_at);

CREATE INDEX invoice_followup_outbox_due_idx ON public.invoice_followup_outbox USING btree (next_attempt_at) WHERE (status = 'pending'::text);

CREATE INDEX invoice_followup_outbox_invoice_idx ON public.invoice_followup_outbox USING btree (invoice_id, created_at);

CREATE INDEX invoice_followup_outbox_shipment_idx ON public.invoice_followup_outbox USING btree (shipment_id, created_at);

CREATE INDEX invoice_line_company_id_idx ON public.invoice_line USING btree (company_id, created_at);

CREATE INDEX invoice_line_invoice_id_idx ON public.invoice_line USING btree (invoice_id);

CREATE INDEX invoice_line_source_selling_cost_idx ON public.invoice_line USING btree (company_id, source_selling_cost_id);

CREATE INDEX invoice_profile_company_id_idx ON public.invoice_profile USING btree (company_id, created_at);

CREATE UNIQUE INDEX invoice_profile_company_unique ON public.invoice_profile USING btree (company_id);

CREATE INDEX invoice_receivable_idx ON public.invoice USING btree (company_id, kind, status, due_date) WHERE (deleted_at IS NULL);

CREATE INDEX invoice_selling_cost_company_id_idx ON public.invoice_selling_cost USING btree (company_id, created_at);

CREATE INDEX invoice_selling_cost_master_job_ref_idx ON public.invoice_selling_cost USING btree (company_id, source_master_job_ref) WHERE (source_master_job_ref IS NOT NULL);

CREATE INDEX invoice_selling_cost_shipment_id_idx ON public.invoice_selling_cost USING btree (shipment_id);

CREATE INDEX invoice_selling_cost_trucking_ref_idx ON public.invoice_selling_cost USING btree (company_id, source_trucking_ref) WHERE (source_trucking_ref IS NOT NULL);

CREATE INDEX invoice_shipment_id_idx ON public.invoice USING btree (shipment_id);

CREATE INDEX master_job_cost_company_id_idx ON public.master_job_cost USING btree (company_id, created_at);

CREATE INDEX master_job_cost_master_job_id_idx ON public.master_job_cost USING btree (company_id, master_job_id);

CREATE INDEX master_job_cost_supplier_invoice_idx ON public.master_job_cost USING btree (supplier_invoice_id) WHERE (supplier_invoice_id IS NOT NULL);

CREATE INDEX receivable_company_id_idx ON public.receivable USING btree (company_id, created_at);

CREATE INDEX receivable_event_company_id_idx ON public.receivable_event USING btree (company_id, created_at);

CREATE INDEX receivable_event_invoice_idx ON public.receivable_event USING btree (invoice_id, created_at);

CREATE UNIQUE INDEX receivable_invoice_unique ON public.receivable USING btree (invoice_id);

CREATE INDEX receivable_mail_customer_idx ON public.receivable_mail USING btree (company_id, customer_id, created_at);

CREATE UNIQUE INDEX receivable_mail_idempotency_unique ON public.receivable_mail USING btree (company_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX receivable_mail_invoice_idx ON public.receivable_mail USING btree (invoice_id, created_at);

CREATE INDEX receivable_note_company_id_idx ON public.receivable_note USING btree (company_id, created_at);

CREATE INDEX receivable_note_invoice_idx ON public.receivable_note USING btree (invoice_id, created_at);

CREATE UNIQUE INDEX receivable_payment_carried_unique ON public.receivable_payment USING btree (invoice_id) WHERE (kind = 'carried_over'::text);

CREATE INDEX receivable_payment_company_id_idx ON public.receivable_payment USING btree (company_id, created_at);

CREATE UNIQUE INDEX receivable_payment_idempotency_unique ON public.receivable_payment USING btree (company_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX receivable_payment_invoice_idx ON public.receivable_payment USING btree (invoice_id, created_at);

CREATE INDEX receivable_payment_waiting_idx ON public.receivable_payment USING btree (company_id, created_at) WHERE ((confirmed_at IS NULL) AND (taken_back_at IS NULL));

CREATE INDEX receivable_seen_company_id_idx ON public.receivable_seen USING btree (company_id, created_at);

CREATE UNIQUE INDEX receivable_seen_unique ON public.receivable_seen USING btree (company_id, user_id, invoice_id, milestone);

CREATE UNIQUE INDEX receivable_settings_company_unique ON public.receivable_settings USING btree (company_id);

CREATE INDEX selling_amount_request_company_id_idx ON public.selling_amount_request USING btree (company_id, created_at);

CREATE INDEX selling_amount_request_company_shipment_idx ON public.selling_amount_request USING btree (company_id, shipment_id);

CREATE INDEX selling_amount_request_company_status_idx ON public.selling_amount_request USING btree (company_id, status, requested_at);

CREATE UNIQUE INDEX selling_amount_request_pending_unique ON public.selling_amount_request USING btree (selling_cost_id) WHERE ((status = 'pending'::text) AND (deleted_at IS NULL));

CREATE INDEX supplier_invoice_company_id_idx ON public.supplier_invoice USING btree (company_id, created_at);

CREATE INDEX supplier_invoice_event_company_id_idx ON public.supplier_invoice_event USING btree (company_id, created_at);

CREATE INDEX supplier_invoice_event_invoice_idx ON public.supplier_invoice_event USING btree (invoice_id, created_at);

CREATE INDEX supplier_invoice_seen_company_id_idx ON public.supplier_invoice_seen USING btree (company_id, created_at);

CREATE UNIQUE INDEX supplier_invoice_seen_user_invoice_unique ON public.supplier_invoice_seen USING btree (company_id, user_id, invoice_id);

CREATE INDEX supplier_invoice_status_idx ON public.supplier_invoice USING btree (company_id, status, due_date) WHERE (deleted_at IS NULL);

CREATE INDEX supplier_invoice_supplier_idx ON public.supplier_invoice USING btree (company_id, supplier_customer_id) WHERE ((deleted_at IS NULL) AND (supplier_customer_id IS NOT NULL));

CREATE UNIQUE INDEX supplier_invoice_supplier_number_unique ON public.supplier_invoice USING btree (company_id, supplier_key, number_key) WHERE ((deleted_at IS NULL) AND (status <> 'refused'::text));

CREATE TRIGGER invoice_cost_real_cost_at BEFORE INSERT OR UPDATE ON public.invoice_cost FOR EACH ROW EXECUTE FUNCTION public.invoice_cost_real_cost_at();

CREATE TRIGGER invoice_guard BEFORE DELETE OR UPDATE ON public.invoice FOR EACH ROW EXECUTE FUNCTION public.invoice_guard();

CREATE TRIGGER invoice_line_guard BEFORE DELETE OR UPDATE ON public.invoice_line FOR EACH ROW EXECUTE FUNCTION public.invoice_line_guard();

ALTER TABLE ONLY public.accounting_export_document
    ADD CONSTRAINT accounting_export_document_export_fk FOREIGN KEY (export_id) REFERENCES public.accounting_export(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.accounting_export_document
    ADD CONSTRAINT accounting_export_document_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.bank_statement_entry
    ADD CONSTRAINT bank_statement_entry_statement_fk FOREIGN KEY (statement_id) REFERENCES public.bank_statement(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.credit_note_request
    ADD CONSTRAINT credit_note_request_invoice_id_invoice_id_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.invoice_change_request
    ADD CONSTRAINT invoice_change_request_invoice_id_invoice_id_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.invoice
    ADD CONSTRAINT invoice_corrects_invoice_id_fk FOREIGN KEY (corrects_invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.invoice_cost
    ADD CONSTRAINT invoice_cost_supplier_invoice_fk FOREIGN KEY (supplier_invoice_id) REFERENCES public.supplier_invoice(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.invoice_followup_outbox
    ADD CONSTRAINT invoice_followup_outbox_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.invoice_line
    ADD CONSTRAINT invoice_line_invoice_id_invoice_id_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.master_job_cost
    ADD CONSTRAINT master_job_cost_supplier_invoice_fk FOREIGN KEY (supplier_invoice_id) REFERENCES public.supplier_invoice(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.receivable_event
    ADD CONSTRAINT receivable_event_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.receivable
    ADD CONSTRAINT receivable_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.receivable_mail
    ADD CONSTRAINT receivable_mail_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.receivable_note
    ADD CONSTRAINT receivable_note_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.receivable_payment
    ADD CONSTRAINT receivable_payment_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.receivable_seen
    ADD CONSTRAINT receivable_seen_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.invoice(id);

ALTER TABLE ONLY public.selling_amount_request
    ADD CONSTRAINT selling_amount_request_selling_cost_id_invoice_selling_cost_id_ FOREIGN KEY (selling_cost_id) REFERENCES public.invoice_selling_cost(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_invoice_event
    ADD CONSTRAINT supplier_invoice_event_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.supplier_invoice(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.supplier_invoice_seen
    ADD CONSTRAINT supplier_invoice_seen_invoice_fk FOREIGN KEY (invoice_id) REFERENCES public.supplier_invoice(id) ON DELETE CASCADE;
