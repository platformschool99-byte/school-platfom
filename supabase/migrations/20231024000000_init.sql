-- ==========================================
-- 1. EXTENSIONS & CORE SETUP
-- ==========================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ==========================================
-- 2. MULTI-TENANCY & AUTHENTICATION
-- ==========================================

CREATE TABLE schools (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE, 
    timezone TEXT DEFAULT 'Africa/Accra',
    paystack_secret_key TEXT NOT NULL,
    paystack_public_key TEXT NOT NULL,
    arkesel_api_key TEXT NOT NULL,
    arkesel_sender_id TEXT NOT NULL,
    dunning_grace_period_days INT DEFAULT 7,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE guardians (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    auth_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE,
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    phone_e164 TEXT NOT NULL, 
    email TEXT,
    full_name TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE students (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    guardian_id UUID REFERENCES guardians(id) ON DELETE RESTRICT,
    student_id TEXT NOT NULL, 
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    date_of_birth DATE,
    gender TEXT CHECK (gender IN ('Male', 'Female', 'Other')),
    current_class_level TEXT NOT NULL, 
    current_stream TEXT, 
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(school_id, student_id)
);

-- ==========================================
-- 3. MODULE 1: FINANCIAL GATEWAY & LEDGER
-- ==========================================

CREATE TABLE invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    student_id UUID REFERENCES students(id) ON DELETE CASCADE,
    invoice_number TEXT NOT NULL,
    description TEXT NOT NULL,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    paid_minor BIGINT NOT NULL DEFAULT 0 CHECK (paid_minor >= 0),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'part_paid', 'paid', 'void')),
    due_date DATE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(school_id, invoice_number)
);

CREATE TABLE payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    student_id UUID REFERENCES students(id) ON DELETE CASCADE,
    invoice_id UUID REFERENCES invoices(id),
    paystack_reference TEXT UNIQUE NOT NULL,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    currency TEXT NOT NULL DEFAULT 'GHS',
    network TEXT NOT NULL, 
    payer_phone TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'success', 'failed')),
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE ledger_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    payment_id UUID REFERENCES payments(id),
    entry_type TEXT NOT NULL CHECK (entry_type IN ('debit', 'credit')),
    account_code TEXT NOT NULL, 
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    reference TEXT NOT NULL,
    description TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ==========================================
-- 4. MODULE 2: ACADEMIC DATA MANAGEMENT
-- ==========================================

CREATE TABLE terms (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    name TEXT NOT NULL, 
    academic_year TEXT NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    is_active BOOLEAN DEFAULT FALSE,
    UNIQUE(school_id, name)
);

CREATE TABLE subjects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    code TEXT NOT NULL,
    UNIQUE(school_id, code)
);

CREATE TABLE grade_boundaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    grade_label TEXT NOT NULL, 
    min_score DECIMAL(5,2) NOT NULL,
    max_score DECIMAL(5,2) NOT NULL,
    UNIQUE(school_id, grade_label)
);

CREATE TABLE scores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    student_id UUID REFERENCES students(id) ON DELETE CASCADE,
    subject_id UUID REFERENCES subjects(id) ON DELETE CASCADE,
    term_id UUID REFERENCES terms(id) ON DELETE CASCADE,
    ca_score DECIMAL(5,2) CHECK (ca_score BETWEEN 0 AND 30), 
    exam_score DECIMAL(5,2) CHECK (exam_score BETWEEN 0 AND 70), 
    total_score DECIMAL(5,2) GENERATED ALWAYS AS (ca_score + exam_score) STORED,
    grade_label TEXT, 
    rank_in_class INTEGER, 
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(school_id, student_id, subject_id, term_id)
);

-- ==========================================
-- 5. ROW LEVEL SECURITY (RLS) POLICIES
-- ==========================================

ALTER TABLE schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE guardians ENABLE ROW LEVEL SECURITY;
ALTER TABLE students ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE scores ENABLE ROW LEVEL SECURITY;

-- Guardians can ONLY see their own students and related data
CREATE POLICY "Guardians view own students" ON students
    FOR SELECT USING (
        guardian_id IN (
            SELECT id FROM guardians WHERE auth_user_id = auth.uid()
        )
    );

CREATE POLICY "Guardians view own invoices" ON invoices
    FOR SELECT USING (
        student_id IN (
            SELECT student_id FROM students WHERE guardian_id IN (
                SELECT id FROM guardians WHERE auth_user_id = auth.uid()
            )
        )
    );

CREATE POLICY "Guardians view own payments" ON payments
    FOR SELECT USING (
        student_id IN (
            SELECT student_id FROM students WHERE guardian_id IN (
                SELECT id FROM guardians WHERE auth_user_id = auth.uid()
            )
        )
    );

CREATE POLICY "Guardians view own scores" ON scores
    FOR SELECT USING (
        student_id IN (
            SELECT student_id FROM students WHERE guardian_id IN (
                SELECT id FROM guardians WHERE auth_user_id = auth.uid()
            )
        )
    );

-- ==========================================
-- 6. HELPER FUNCTIONS (AUTOMATION)
-- ==========================================

-- Function 1: Seed BECE 2023 Grading Scale for a new school
CREATE OR REPLACE FUNCTION seed_bece_grades(p_school_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
    INSERT INTO grade_boundaries (school_id, grade_label, min_score, max_score) VALUES
    (p_school_id, '1', 80, 100),
    (p_school_id, '2', 70, 79),
    (p_school_id, '3', 60, 69),
    (p_school_id, '4', 55, 59),
    (p_school_id, '5', 50, 54),
    (p_school_id, '6', 45, 49),
    (p_school_id, '7', 40, 44),
    (p_school_id, '8', 35, 39),
    (p_school_id, '9', 0, 34)
    ON CONFLICT DO NOTHING;
END;
$$;

-- Function 2: Process Payment Allocation (Double-Entry Ledger & Invoice Update)
CREATE OR REPLACE FUNCTION allocate_payment_to_invoice(p_payment_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    v_payment RECORD;
    v_invoice RECORD;
    v_remaining BIGINT;
BEGIN
    -- 1. Get the payment details
    SELECT * INTO v_payment FROM payments WHERE id = p_payment_id AND status = 'success';
    IF NOT FOUND THEN RETURN; END IF;

    -- 2. Get the target invoice
    SELECT * INTO v_invoice FROM invoices WHERE id = v_payment.invoice_id;
    IF NOT FOUND THEN RETURN; END IF;

    -- 3. Calculate how much of this payment applies to the invoice
    v_remaining := v_invoice.amount_minor - v_invoice.paid_minor;
    
    -- 4. Update the invoice paid amount and status
    UPDATE invoices 
    SET 
        paid_minor = paid_minor + LEAST(v_payment.amount_minor, v_remaining),
        status = CASE 
            WHEN (paid_minor + LEAST(v_payment.amount_minor, v_remaining)) >= amount_minor THEN 'paid' 
            ELSE 'part_paid' 
        END
    WHERE id = v_invoice.id;

   