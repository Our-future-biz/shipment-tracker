-- Baseline of the customers database (December 2026). One file instead of the 44 migrations that
-- built it (0000-0043; they are in the git history): its tables, indexes, constraints,
-- functions, triggers and seed data, dumped with pg_dump from a database those migrations created.
-- Databases that had run them were moved onto this file with scripts/rebaseline-migrations.ts.
-- Later changes are new migrations made by drizzle-kit, as before.

-- Dumped from database version 18.3 (Debian 18.3-1.pgdg13+1)
-- Dumped by pg_dump version 18.3 (Debian 18.3-1.pgdg13+1)

SET check_function_bodies = false;

CREATE TABLE public.company_approval_message (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    thread_id uuid NOT NULL,
    author_user_id uuid,
    author text DEFAULT ''::text NOT NULL,
    text text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.company_approval_participant (
    company_id uuid NOT NULL,
    thread_id uuid NOT NULL,
    user_id uuid NOT NULL,
    member boolean DEFAULT false NOT NULL,
    added_by_user_id uuid,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    last_read_at timestamp with time zone
);

CREATE TABLE public.company_registration (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    link_id uuid CONSTRAINT company_registration_link_id_not_null1 NOT NULL,
    customer_id uuid,
    already_in_database boolean DEFAULT false NOT NULL,
    company_name text NOT NULL,
    ico text DEFAULT ''::text NOT NULL,
    dic text DEFAULT ''::text NOT NULL,
    registered_address text DEFAULT ''::text NOT NULL,
    city text DEFAULT ''::text NOT NULL,
    country text DEFAULT ''::text NOT NULL,
    data_source text DEFAULT ''::text NOT NULL,
    roles text[] NOT NULL,
    contact_first_name text NOT NULL,
    contact_last_name text NOT NULL,
    contact_email text DEFAULT ''::text NOT NULL,
    contact_phone text DEFAULT ''::text NOT NULL,
    contact_role text,
    terms_name text NOT NULL,
    terms_url text NOT NULL,
    terms_accepted_at timestamp with time zone NOT NULL,
    requested_by text DEFAULT ''::text NOT NULL,
    requested_by_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by text DEFAULT ''::text NOT NULL,
    decided_at timestamp with time zone,
    comment text DEFAULT ''::text NOT NULL,
    answer_seen_at timestamp with time zone,
    CONSTRAINT company_registration_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text])))
);

CREATE TABLE public.company_registration_link (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    token_hash text NOT NULL,
    roles text[] NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    created_by text DEFAULT ''::text NOT NULL,
    created_by_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    revoked_at timestamp with time zone
);

CREATE TABLE public.company_registration_settings (
    company_id uuid NOT NULL,
    terms_name text DEFAULT ''::text NOT NULL,
    terms_url text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.contact (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    customer_id uuid NOT NULL,
    name text NOT NULL,
    email text DEFAULT ''::text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    role text DEFAULT 'Logistics Manager'::text NOT NULL,
    is_main boolean DEFAULT false NOT NULL,
    company_id uuid NOT NULL,
    first_name text DEFAULT ''::text NOT NULL,
    last_name text DEFAULT ''::text NOT NULL,
    CONSTRAINT contact_role_check CHECK ((role = ANY (ARRAY['Purchasing / Procurement'::text, 'Customer Service'::text, 'Logistics Manager'::text, 'Warehouse'::text, 'Finance / Accounting'::text, 'Sales'::text, 'Management'::text, 'Owner'::text, 'Dispatch / Operations'::text, 'Claims'::text, 'Pricing / Tariffs'::text, 'Accounts payable'::text])))
);

CREATE TABLE public.customer (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    ico text NOT NULL,
    dic text DEFAULT ''::text NOT NULL,
    company_name text NOT NULL,
    legal_form text DEFAULT ''::text NOT NULL,
    registered_address text DEFAULT ''::text NOT NULL,
    city text DEFAULT ''::text NOT NULL,
    country text DEFAULT 'CZ'::text NOT NULL,
    company_status text DEFAULT ''::text NOT NULL,
    registration_date date,
    nace text DEFAULT ''::text NOT NULL,
    data_source text DEFAULT 'ARES'::text NOT NULL,
    last_registry_update text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'Prospect'::text NOT NULL,
    sales_owner text DEFAULT ''::text NOT NULL,
    label text DEFAULT 'TARGET CUSTOMER'::text NOT NULL,
    credit_limit numeric(14,2) DEFAULT 0 NOT NULL,
    payment_terms text DEFAULT ''::text NOT NULL,
    freight_payment_terms text DEFAULT ''::text NOT NULL,
    duty_payment_terms text DEFAULT ''::text NOT NULL,
    company_website text DEFAULT ''::text NOT NULL,
    logo_data text DEFAULT ''::text NOT NULL,
    logo_source text DEFAULT ''::text NOT NULL,
    logo_updated_at text DEFAULT ''::text NOT NULL,
    total_revenue numeric(14,2) DEFAULT 0 NOT NULL,
    total_profit numeric(14,2) DEFAULT 0 NOT NULL,
    total_shipments integer DEFAULT 0 NOT NULL,
    last_activity_date date,
    currency text DEFAULT 'EUR'::text NOT NULL,
    company_id uuid NOT NULL,
    sales_owner_user_id uuid,
    industry text DEFAULT ''::text NOT NULL,
    typical_cargo text DEFAULT ''::text NOT NULL,
    stability text DEFAULT ''::text NOT NULL,
    risk_level text DEFAULT ''::text NOT NULL,
    roles text[] DEFAULT '{customer}'::text[] NOT NULL,
    secondary_currencies text[] DEFAULT '{}'::text[] NOT NULL,
    supplier_rating smallint,
    supplier_rating_reason text DEFAULT ''::text CONSTRAINT customer_supplier_rating_reason_not_null1 NOT NULL,
    supplier_rating_by text DEFAULT ''::text NOT NULL,
    supplier_rating_by_user_id uuid,
    supplier_rating_at timestamp with time zone,
    supplier_payment_days integer,
    supplier_currency text,
    supplier_vat_unreliable boolean DEFAULT false NOT NULL,
    supplier_bank_account_published boolean DEFAULT false NOT NULL,
    supplier_vat_checked_at date,
    supplier_bank_accounts text[] DEFAULT '{}'::text[] NOT NULL,
    supplier_bank_accounts_changed_at timestamp with time zone,
    supplier_bank_accounts_changed_by_user_id uuid,
    supplier_bank_accounts_changed_by text DEFAULT ''::text NOT NULL,
    approval_status text DEFAULT ''::text NOT NULL,
    approval_requested_by text DEFAULT ''::text NOT NULL,
    approval_requested_by_user_id uuid,
    approval_requested_at timestamp with time zone,
    approval_quote_number text DEFAULT ''::text NOT NULL,
    approval_decision text DEFAULT ''::text NOT NULL,
    approval_decided_by text DEFAULT ''::text NOT NULL,
    approval_decided_by_user_id uuid,
    approval_decided_at timestamp with time zone,
    approval_comment text DEFAULT ''::text NOT NULL,
    approval_answer_seen_at timestamp with time zone,
    language text DEFAULT 'en'::text NOT NULL,
    screening_result text DEFAULT ''::text CONSTRAINT customer_screening_result_not_null1 NOT NULL,
    screening_lists text DEFAULT ''::text CONSTRAINT customer_screening_lists_not_null1 NOT NULL,
    screening_note text DEFAULT ''::text CONSTRAINT customer_screening_note_not_null1 NOT NULL,
    screened_by text DEFAULT ''::text NOT NULL,
    screened_by_user_id uuid,
    screened_at timestamp with time zone,
    supplier_bank_accounts_confirmation text DEFAULT ''::text NOT NULL,
    supplier_bank_accounts_confirmed_by text DEFAULT ''::text NOT NULL,
    CONSTRAINT customer_approval_decision_check CHECK ((approval_decision = ANY (ARRAY[''::text, 'approved'::text, 'declined'::text]))),
    CONSTRAINT customer_approval_status_check CHECK ((approval_status = ANY (ARRAY[''::text, 'pending'::text, 'declined'::text]))),
    CONSTRAINT customer_label_check CHECK ((label = ANY (ARRAY['KEY ACCOUNT'::text, 'STANDARD'::text, 'TARGET CUSTOMER'::text, 'RISK'::text]))),
    CONSTRAINT customer_language_check CHECK ((language = ANY (ARRAY['cs'::text, 'en'::text]))),
    CONSTRAINT customer_risk_level_check CHECK ((risk_level = ANY (ARRAY[''::text, 'Low'::text, 'Medium'::text, 'High'::text]))),
    CONSTRAINT customer_roles_check CHECK (((cardinality(roles) > 0) AND (roles <@ ARRAY['customer'::text, 'haulier'::text, 'rail_operator'::text, 'first_last_mile_haulier'::text, 'shipping_line'::text, 'co_loader'::text]))),
    CONSTRAINT customer_screening_result_check CHECK ((screening_result = ANY (ARRAY[''::text, 'clear'::text, 'possible_match'::text, 'match'::text]))),
    CONSTRAINT customer_status_check CHECK ((status = ANY (ARRAY['Active'::text, 'Prospect'::text, 'Inactive'::text]))),
    CONSTRAINT customer_supplier_payment_days_check CHECK (((supplier_payment_days >= 0) AND (supplier_payment_days <= 365))),
    CONSTRAINT customer_supplier_rating_check CHECK (((supplier_rating >= 0) AND (supplier_rating <= 5)))
);

CREATE TABLE public.customer_address (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    label text DEFAULT ''::text NOT NULL,
    street text DEFAULT ''::text NOT NULL,
    city text DEFAULT ''::text NOT NULL,
    postal_code text DEFAULT ''::text NOT NULL,
    country text DEFAULT ''::text NOT NULL,
    types text[] NOT NULL,
    CONSTRAINT customer_address_types_check CHECK (((cardinality(types) > 0) AND (types <@ ARRAY['Registered'::text, 'Billing'::text, 'Paperwork'::text, 'Pickup'::text, 'Delivery'::text, 'Warehouse'::text])))
);

CREATE TABLE public.customer_document (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    customer_id uuid NOT NULL,
    name text NOT NULL,
    type text DEFAULT 'Other'::text NOT NULL,
    file_name text DEFAULT ''::text NOT NULL,
    file_type text DEFAULT ''::text NOT NULL,
    file_size bigint DEFAULT 0 NOT NULL,
    file_data text DEFAULT ''::text NOT NULL,
    company_id uuid NOT NULL,
    valid_to date,
    CONSTRAINT customer_document_type_check CHECK ((type = ANY (ARRAY['Contract'::text, 'NDA'::text, 'Power of attorney'::text, 'Customs'::text, 'Other'::text, 'Carrier liability insurance'::text, 'Transport licence'::text, 'Framework agreement'::text, 'Certificate'::text])))
);

CREATE TABLE public.customer_invoice (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    customer_id uuid NOT NULL,
    invoice_number text NOT NULL,
    amount numeric(14,2) DEFAULT 0 NOT NULL,
    due_date date,
    status text DEFAULT 'Open'::text NOT NULL,
    issued_at date,
    company_id uuid NOT NULL,
    currency text DEFAULT 'CZK'::text NOT NULL,
    source text DEFAULT 'typed'::text NOT NULL,
    invoice_id uuid,
    left_to_pay numeric(14,2),
    paid_on date,
    CONSTRAINT customer_invoice_source_check CHECK ((source = ANY (ARRAY['typed'::text, 'invoicing'::text]))),
    CONSTRAINT customer_invoice_status_check CHECK ((status = ANY (ARRAY['Open'::text, 'Overdue'::text, 'Paid'::text, 'Credited'::text, 'Cancelled'::text])))
);

CREATE TABLE public.customer_list_pref (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    user_id uuid NOT NULL,
    pref_key text NOT NULL,
    value jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE public.customer_note (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    customer_id uuid NOT NULL,
    type text DEFAULT 'Note'::text NOT NULL,
    content text NOT NULL,
    author text DEFAULT ''::text NOT NULL,
    company_id uuid NOT NULL,
    colleagues text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT customer_note_type_check CHECK ((type = ANY (ARRAY['Note'::text, 'Email'::text, 'Call'::text, 'Follow-up'::text, 'Visit'::text])))
);

CREATE TABLE public.customer_screening (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    result text NOT NULL,
    lists text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    screened_by text DEFAULT ''::text NOT NULL,
    screened_by_user_id uuid,
    CONSTRAINT customer_screening_result_check CHECK ((result = ANY (ARRAY['clear'::text, 'possible_match'::text, 'match'::text])))
);

CREATE TABLE public.customer_site (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    label text NOT NULL,
    kind text DEFAULT 'both'::text NOT NULL,
    street text DEFAULT ''::text NOT NULL,
    postcode text NOT NULL,
    city text DEFAULT ''::text NOT NULL,
    country text DEFAULT 'CZ'::text NOT NULL,
    lat double precision,
    lng double precision,
    opening_hours text DEFAULT ''::text NOT NULL,
    avizace_name text DEFAULT ''::text NOT NULL,
    avizace_phone text DEFAULT ''::text NOT NULL,
    avizace_email text DEFAULT ''::text NOT NULL,
    loading_notes text DEFAULT ''::text NOT NULL,
    tail_lift_needed boolean DEFAULT false NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    address_id uuid,
    CONSTRAINT customer_site_kind_check CHECK ((kind = ANY (ARRAY['loading'::text, 'delivery'::text, 'both'::text])))
);

CREATE TABLE public.customer_supplier_rating (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    company_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    rating smallint,
    reason text DEFAULT ''::text NOT NULL,
    set_by text DEFAULT ''::text NOT NULL,
    set_by_user_id uuid,
    CONSTRAINT customer_supplier_rating_rating_check CHECK (((rating >= 0) AND (rating <= 5)))
);

ALTER TABLE ONLY public.company_approval_message
    ADD CONSTRAINT company_approval_message_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.company_approval_participant
    ADD CONSTRAINT company_approval_participant_thread_id_user_id_pk PRIMARY KEY (thread_id, user_id);

ALTER TABLE ONLY public.company_registration_link
    ADD CONSTRAINT company_registration_link_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.company_registration
    ADD CONSTRAINT company_registration_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.company_registration_settings
    ADD CONSTRAINT company_registration_settings_pkey PRIMARY KEY (company_id);

ALTER TABLE ONLY public.contact
    ADD CONSTRAINT contact_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer_address
    ADD CONSTRAINT customer_address_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer_document
    ADD CONSTRAINT customer_document_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer_invoice
    ADD CONSTRAINT customer_invoice_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer_list_pref
    ADD CONSTRAINT customer_list_pref_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer_note
    ADD CONSTRAINT customer_note_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer
    ADD CONSTRAINT customer_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer_screening
    ADD CONSTRAINT customer_screening_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer_site
    ADD CONSTRAINT customer_site_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer_supplier_rating
    ADD CONSTRAINT customer_supplier_rating_pkey PRIMARY KEY (id);

CREATE INDEX company_approval_message_company_idx ON public.company_approval_message USING btree (company_id, created_at);

CREATE INDEX company_approval_message_thread_idx ON public.company_approval_message USING btree (thread_id, created_at);

CREATE INDEX company_approval_participant_user_idx ON public.company_approval_participant USING btree (company_id, user_id);

CREATE INDEX company_registration_company_idx ON public.company_registration USING btree (company_id, created_at);

CREATE INDEX company_registration_customer_idx ON public.company_registration USING btree (customer_id);

CREATE INDEX company_registration_link_company_idx ON public.company_registration_link USING btree (company_id, created_at);

CREATE UNIQUE INDEX company_registration_link_id_idx ON public.company_registration USING btree (link_id);

CREATE UNIQUE INDEX company_registration_link_token_idx ON public.company_registration_link USING btree (token_hash);

CREATE INDEX contact_company_id_idx ON public.contact USING btree (company_id, created_at);

CREATE INDEX contact_customer_id_idx ON public.contact USING btree (customer_id);

CREATE UNIQUE INDEX contact_one_main_per_customer ON public.contact USING btree (customer_id) WHERE (is_main AND (deleted_at IS NULL));

CREATE INDEX customer_address_company_id_idx ON public.customer_address USING btree (company_id, created_at);

CREATE INDEX customer_address_customer_id_idx ON public.customer_address USING btree (customer_id);

CREATE UNIQUE INDEX customer_address_one_billing ON public.customer_address USING btree (customer_id) WHERE (('Billing'::text = ANY (types)) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX customer_address_one_registered ON public.customer_address USING btree (customer_id) WHERE (('Registered'::text = ANY (types)) AND (deleted_at IS NULL));

CREATE INDEX customer_approval_idx ON public.customer USING btree (company_id, approval_requested_at) WHERE (approval_requested_at IS NOT NULL);

CREATE UNIQUE INDEX customer_company_country_ico_unique ON public.customer USING btree (company_id, country, ico) WHERE ((deleted_at IS NULL) AND (ico <> ''::text));

CREATE INDEX customer_company_id_idx ON public.customer USING btree (company_id, created_at);

CREATE INDEX customer_document_company_id_idx ON public.customer_document USING btree (company_id, created_at);

CREATE INDEX customer_document_customer_id_idx ON public.customer_document USING btree (customer_id);

CREATE INDEX customer_invoice_company_id_idx ON public.customer_invoice USING btree (company_id, created_at);

CREATE INDEX customer_invoice_customer_id_idx ON public.customer_invoice USING btree (customer_id);

CREATE INDEX customer_invoice_invoice_id_idx ON public.customer_invoice USING btree (company_id, invoice_id);

CREATE INDEX customer_invoice_status_idx ON public.customer_invoice USING btree (status);

CREATE INDEX customer_list_pref_company_id_idx ON public.customer_list_pref USING btree (company_id, created_at);

CREATE UNIQUE INDEX customer_list_pref_user_key_unique ON public.customer_list_pref USING btree (company_id, user_id, pref_key) WHERE (deleted_at IS NULL);

CREATE INDEX customer_note_company_id_idx ON public.customer_note USING btree (company_id, created_at);

CREATE INDEX customer_note_customer_id_idx ON public.customer_note USING btree (customer_id);

CREATE INDEX customer_note_last_contact_idx ON public.customer_note USING btree (customer_id, created_at) WHERE (deleted_at IS NULL);

CREATE INDEX customer_screening_company_id_idx ON public.customer_screening USING btree (company_id, created_at);

CREATE INDEX customer_screening_customer_id_idx ON public.customer_screening USING btree (customer_id, created_at);

CREATE INDEX customer_site_company_id_idx ON public.customer_site USING btree (company_id, created_at);

CREATE INDEX customer_site_customer_id_idx ON public.customer_site USING btree (customer_id);

CREATE UNIQUE INDEX customer_site_one_default ON public.customer_site USING btree (customer_id) WHERE (is_default AND (deleted_at IS NULL));

CREATE UNIQUE INDEX customer_site_one_per_address ON public.customer_site USING btree (address_id) WHERE ((address_id IS NOT NULL) AND (deleted_at IS NULL));

CREATE INDEX customer_status_idx ON public.customer USING btree (status);

CREATE INDEX customer_supplier_rating_company_id_idx ON public.customer_supplier_rating USING btree (company_id, created_at);

CREATE INDEX customer_supplier_rating_customer_id_idx ON public.customer_supplier_rating USING btree (customer_id, created_at);

ALTER TABLE ONLY public.company_registration
    ADD CONSTRAINT company_registration_customer_id_customer_id_fk FOREIGN KEY (customer_id) REFERENCES public.customer(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.company_registration
    ADD CONSTRAINT company_registration_link_id_company_registration_link_id_fk FOREIGN KEY (link_id) REFERENCES public.company_registration_link(id);

ALTER TABLE ONLY public.contact
    ADD CONSTRAINT contact_customer_id_customer_id_fk FOREIGN KEY (customer_id) REFERENCES public.customer(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customer_address
    ADD CONSTRAINT customer_address_customer_id_customer_id_fk FOREIGN KEY (customer_id) REFERENCES public.customer(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customer_document
    ADD CONSTRAINT customer_document_customer_id_customer_id_fk FOREIGN KEY (customer_id) REFERENCES public.customer(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customer_invoice
    ADD CONSTRAINT customer_invoice_customer_id_customer_id_fk FOREIGN KEY (customer_id) REFERENCES public.customer(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customer_note
    ADD CONSTRAINT customer_note_customer_id_customer_id_fk FOREIGN KEY (customer_id) REFERENCES public.customer(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customer_screening
    ADD CONSTRAINT customer_screening_customer_id_customer_id_fk FOREIGN KEY (customer_id) REFERENCES public.customer(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customer_site
    ADD CONSTRAINT customer_site_address_id_customer_address_id_fk FOREIGN KEY (address_id) REFERENCES public.customer_address(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.customer_site
    ADD CONSTRAINT customer_site_customer_id_customer_id_fk FOREIGN KEY (customer_id) REFERENCES public.customer(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customer_supplier_rating
    ADD CONSTRAINT customer_supplier_rating_customer_id_customer_id_fk FOREIGN KEY (customer_id) REFERENCES public.customer(id) ON DELETE CASCADE;
