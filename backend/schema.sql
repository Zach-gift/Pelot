-- ==============================================================================
-- Pelot Loan Tracker - Comprehensive Database Schema & 22 Realistic Borrowers Seed
-- PostgreSQL / Supabase
-- ==============================================================================

-- 1. Enable Required Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Clean Existing Tables
DROP TABLE IF EXISTS public.device_push_tokens CASCADE;
DROP TABLE IF EXISTS public.password_reset_codes CASCADE;
DROP TABLE IF EXISTS public.payments CASCADE;
DROP TABLE IF EXISTS public.loans CASCADE;
DROP TABLE IF EXISTS public.borrowers CASCADE;
DROP TABLE IF EXISTS public.notifications CASCADE;
DROP TABLE IF EXISTS public.profiles CASCADE;

-- 3. Create Tables
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT,
  pin_hash TEXT,
  role TEXT DEFAULT 'loan_officer',
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE public.password_reset_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempt_count INT NOT NULL DEFAULT 0,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX password_reset_codes_profile_created_idx
  ON public.password_reset_codes (profile_id, created_at DESC);

CREATE TABLE public.borrowers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  location TEXT,
  risk TEXT DEFAULT 'Low',
  national_id TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE public.loans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  borrower_id UUID NOT NULL REFERENCES public.borrowers(id) ON DELETE CASCADE,
  loan_reference TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL DEFAULT 'Personal Loan',
  principal_amount NUMERIC(12, 2) NOT NULL CHECK (principal_amount > 0),
  interest_rate NUMERIC(5, 2) NOT NULL DEFAULT 0.00,
  term_months INT NOT NULL DEFAULT 1,
  balance_remaining NUMERIC(12, 2) NOT NULL CHECK (balance_remaining >= 0),
  status TEXT NOT NULL DEFAULT 'Current',
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id UUID NOT NULL REFERENCES public.loans(id) ON DELETE CASCADE,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL DEFAULT 'EFT',
  transaction_ref TEXT,
  paid_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE TABLE public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'payment_due',
  priority TEXT NOT NULL DEFAULT 'medium',
  is_read BOOLEAN NOT NULL DEFAULT false,
  read_at TIMESTAMPTZ,
  action_route TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX notifications_recipient_created_idx
  ON public.notifications (recipient_id, created_at DESC);

CREATE TABLE public.device_push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  expo_push_token TEXT NOT NULL,
  device_type TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_used_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  UNIQUE (profile_id, expo_push_token)
);

-- 4. Seed Profile
INSERT INTO public.profiles (id, username, email, role)
VALUES ('00000000-0000-0000-0000-000000000001', 'admin', 'admin@pelot.co.za', 'admin');

-- 5. Seed 22 Realistic Borrowers, Loans & Payments
DO $$
DECLARE
  b_kabelo UUID;
  b_sipho UUID;
  b_busisiwe UUID;
  b_thabo UUID;
  b_nandi UUID;
  b_alina UUID;
  b_mark UUID;
  b_robert UUID;
  b_lerato UUID;
  b_bongani UUID;
  b_fatima UUID;
  b_johan UUID;
  b_zanele UUID;
  b_pieter UUID;
  b_ayanda UUID;
  b_david UUID;
  b_charlotte UUID;
  b_sibusiso UUID;
  b_kevin UUID;
  b_nomsa UUID;
  b_hendrik UUID;
  b_thembi UUID;

  l_id UUID;
BEGIN
  -- 1. Kabelo Dlamini
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Kabelo Dlamini', '+27 82 445 1188', 'kabelo.d@gmail.com', 'Soweto, Johannesburg', 'High', 'Pays mostly on time, but two recent instalments were missed.')
  RETURNING id INTO b_kabelo;

  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_kabelo, 'LN-1042', 'Taxi Fleet Maintenance', 18000.00, 14200.00, '2026-09-12', CURRENT_DATE, 'Overdue')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 1500.00, 'Bank Transfer', '2026-10-12'),
    (l_id, 1200.00, 'Debit Order', '2026-10-04'),
    (l_id, 1100.00, 'Cash', '2026-09-28');

  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_kabelo, 'LN-1188', 'School Fees Advance', 12000.00, 9800.00, '2026-10-01', '2026-11-25', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 800.00, 'Bank Transfer', '2026-11-09'),
    (l_id, 700.00, 'Debit Order', '2026-10-30');

  -- 2. Sipho Sithole
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Sipho Sithole', '+27 73 914 0041', 'sipho.sithole@outlook.com', 'Mitchells Plain, Cape Town', 'Moderate', 'Consistent record of direct debits.')
  RETURNING id INTO b_sipho;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_sipho, 'LN-0988', 'Spaza Store Inventory', 15000.00, 12450.00, '2026-08-15', '2026-11-28', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 2450.00, 'Debit Order', '2026-11-11'),
    (l_id, 2600.00, 'Debit Order', '2026-10-15');

  -- 3. Busisiwe Mthembu
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Busisiwe Mthembu', '+27 84 219 8831', 'busi.mthembu@vodamail.co.za', 'Umlazi, Durban', 'Low', 'Always settles 2-3 days before scheduled date.')
  RETURNING id INTO b_busisiwe;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_busisiwe, 'LN-1102', 'Catering Equipment Hire', 20000.00, 6100.00, '2026-07-01', '2026-12-05', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 2000.00, 'EFT', '2026-11-14'),
    (l_id, 3500.00, 'EFT', '2026-10-28'),
    (l_id, 4200.00, 'EFT', '2026-09-30');

  -- 4. Thabo Khumalo
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Thabo Khumalo', '+27 71 882 4901', 'tkhumalo.tech@gmail.com', 'Mamelodi, Pretoria', 'High', 'Follow up via SMS or in-person.')
  RETURNING id INTO b_thabo;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_thabo, 'LN-1055', 'Vehicle Repair Loan', 16000.00, 15600.00, '2026-09-10', '2026-11-17', 'Overdue')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 1200.00, 'Cash', '2026-10-28');

  -- 5. Nandi Ndlovu
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Nandi Ndlovu', '+27 60 554 9012', 'nandi.n@icloud.com', 'Pietermaritzburg, KZN', 'High', 'Restructured to bi-weekly instalments.')
  RETURNING id INTO b_nandi;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_nandi, 'LN-0871', 'Emergency Medical Advance', 10000.00, 8750.00, '2026-08-01', '2026-11-10', 'Overdue')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 1000.00, 'Mobile Money', '2026-10-15');

  -- 6. Alina Mokoena
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Alina Mokoena', '+27 83 310 9923', 'alina.mokoena@gmail.com', 'Bloemfontein, Free State', 'Low', 'Salaried government employee.')
  RETURNING id INTO b_alina;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_alina, 'LN-1204', 'Home Improvement', 12000.00, 4800.00, '2026-08-01', '2026-12-01', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 2400.00, 'Debit Order', '2026-11-01'),
    (l_id, 2400.00, 'Debit Order', '2026-10-01');

  -- 7. Mark van der Merwe
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Mark van der Merwe', '+27 82 770 1234', 'mark@vdmcontracting.co.za', 'Stellenbosch, Western Cape', 'Low', 'Sub-contractor with short-term bridge loans.')
  RETURNING id INTO b_mark;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_mark, 'LN-1215', 'Timber & Tools Bridge', 15000.00, 2450.00, '2026-09-15', '2026-11-29', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 5000.00, 'EFT', '2026-10-29'),
    (l_id, 7550.00, 'EFT', '2026-10-15');

  -- 8. Robert Nkosi
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Robert Nkosi', '+27 76 432 0987', 'robert.nkosi@transnet.net', 'Germiston, Gauteng', 'Moderate', 'Railway engineer.')
  RETURNING id INTO b_robert;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_robert, 'LN-1190', 'Agricultural Starter Pack', 25000.00, 18300.00, '2026-10-01', '2026-12-02', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 6100.00, 'Bank Transfer', '2026-11-02');

  -- 9. Lerato Radebe
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Lerato Radebe', '+27 79 321 4455', 'lerato.radebe@gmail.com', 'Tembisa, Gauteng', 'Low', 'Runs beauty salon.')
  RETURNING id INTO b_lerato;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_lerato, 'LN-1220', 'Hair Salon Stock', 7000.00, 3500.00, '2026-09-07', '2026-12-07', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 1750.00, 'Cash', '2026-11-07');

  -- 10. Bongani Zulu
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Bongani Zulu', '+27 81 200 7865', 'bzulu@telkomsa.net', 'Empangeni, KZN', 'Moderate', 'Sugarcane logistics worker.')
  RETURNING id INTO b_bongani;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_bongani, 'LN-1144', 'Motorbike Courier Advance', 18000.00, 14000.00, '2026-08-15', '2026-11-30', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 3500.00, 'Bank Transfer', '2026-10-31');

  -- 11. Fatima Patel (Settled)
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Fatima Patel', '+27 82 991 3342', 'fatima.textiles@fnbconnect.co.za', 'Fordsburg, Johannesburg', 'Low', 'Settled in full early.')
  RETURNING id INTO b_fatima;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_fatima, 'LN-1002', 'Silk & Fabric Import', 35000.00, 0.00, '2026-05-10', '2026-11-25', 'Completed')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 8500.00, 'EFT', '2026-11-12'),
    (l_id, 10000.00, 'EFT', '2026-10-10');

  -- 12. Johan Botha
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Johan Botha', '+27 83 456 7810', 'johan@bothafarming.co.za', 'Paarl, Western Cape', 'Low', 'Solar water pump installation.')
  RETURNING id INTO b_johan;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_johan, 'LN-1230', 'Solar Water Pump Kit', 40000.00, 32000.00, '2026-10-15', '2026-12-15', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 8000.00, 'EFT', '2026-11-15');

  -- 13. Zanele Khanyile
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Zanele Khanyile', '+27 72 109 8871', 'zanele.k@gmail.com', 'KwaMashu, Durban', 'High', 'Promised lump sum by month end.')
  RETURNING id INTO b_zanele;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_zanele, 'LN-1077', 'Tuckshop Freezer Purchase', 9000.00, 7900.00, '2026-08-10', '2026-11-13', 'Overdue')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 900.00, 'Cash', '2026-10-20');

  -- 14. Pieter de Villiers
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Pieter de Villiers', '+27 82 301 9984', 'pieter.devilliers@mweb.co.za', 'Centurion, Pretoria', 'Low', 'Mechanical workshop owner.')
  RETURNING id INTO b_pieter;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_pieter, 'LN-1198', 'Diagnostic Scanner Upgrade', 15000.00, 11200.00, '2026-10-03', '2026-12-03', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 3750.00, 'EFT', '2026-11-03');

  -- 15. Ayanda Mabaso
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Ayanda Mabaso', '+27 78 889 2210', 'ayanda.mabaso@discovery.co.za', 'Sandton, Johannesburg', 'Low', 'Corporate accountant.')
  RETURNING id INTO b_ayanda;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_ayanda, 'LN-1165', 'Executive MBA Tuition', 24000.00, 16000.00, '2026-08-27', '2026-11-27', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 4000.00, 'Debit Order', '2026-10-27');

  -- 16. David Molefe
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('David Molefe', '+27 71 445 6780', 'dmolefe@polokwane.gov.za', 'Polokwane, Limpopo', 'Moderate', 'Municipal supervisor.')
  RETURNING id INTO b_david;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_david, 'LN-1172', 'Livestock Fencing Feed', 12000.00, 9500.00, '2026-09-10', '2026-12-10', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 2500.00, 'Bank Transfer', '2026-11-10');

  -- 17. Charlotte Coetzee (Settled)
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Charlotte Coetzee', '+27 82 550 3319', 'charlotte@bloomflorist.co.za', 'Nelspruit, Mpumalanga', 'Low', 'Seasonal florist loan settled.')
  RETURNING id INTO b_charlotte;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_charlotte, 'LN-1089', 'Mothers Day Bulk Blooms', 18000.00, 0.00, '2026-05-01', '2026-11-18', 'Completed')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 6000.00, 'EFT', '2026-11-18');

  -- 18. Sibusiso Zwane
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Sibusiso Zwane', '+27 73 890 1144', 'szwane@sasol.com', 'Secunda, Mpumalanga', 'Moderate', 'Sasol artisan.')
  RETURNING id INTO b_sibusiso;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_sibusiso, 'LN-1211', 'Roofing Tiles & Timber', 26000.00, 21400.00, '2026-10-06', '2026-12-06', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 5350.00, 'Debit Order', '2026-11-06');

  -- 19. Kevin Pillay
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Kevin Pillay', '+27 84 667 9002', 'kevin.pillay@autospares.co.za', 'Phoenix, Durban', 'Low', 'Family auto dealership.')
  RETURNING id INTO b_kevin;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_kevin, 'LN-1150', 'Tyre Inventory Restock', 16500.00, 8200.00, '2026-08-18', '2026-12-18', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 2750.00, 'Bank Transfer', '2026-11-18');

  -- 20. Nomsa Chauke
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Nomsa Chauke', '+27 76 112 5567', 'nomsa.chauke@unisa.ac.za', 'Sunnyside, Pretoria', 'Low', 'UNISA Lecturer.')
  RETURNING id INTO b_nomsa;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_nomsa, 'LN-1201', 'Laptop & Lab Equipment', 10800.00, 5400.00, '2026-08-24', '2026-11-24', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 1800.00, 'Debit Order', '2026-10-24');

  -- 21. Hendrik Potgieter
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Hendrik Potgieter', '+27 82 998 1123', 'hendrik@potgieterbakkies.co.za', 'Rustenburg, North West', 'Moderate', 'Used car dealer.')
  RETURNING id INTO b_hendrik;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_hendrik, 'LN-1244', 'Bakkie Fleet Trade-In', 35000.00, 28000.00, '2026-10-08', '2026-12-08', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 7000.00, 'EFT', '2026-11-08');

  -- 22. Thembi Ndaba
  INSERT INTO public.borrowers (name, phone, email, location, risk, notes)
  VALUES ('Thembi Ndaba', '+27 83 441 7709', 'thembi.ndaba@standardbank.co.za', 'Randburg, Gauteng', 'Low', 'Standard Bank branch consultant.')
  RETURNING id INTO b_thembi;
  INSERT INTO public.loans (borrower_id, loan_reference, title, principal_amount, balance_remaining, start_date, due_date, status)
  VALUES (b_thembi, 'LN-1225', 'Holiday Travel Advance', 12000.00, 7200.00, '2026-09-14', '2026-12-14', 'Current')
  RETURNING id INTO l_id;
  INSERT INTO public.payments (loan_id, amount, payment_method, paid_at) VALUES
    (l_id, 2400.00, 'Debit Order', '2026-11-14');

END $$;
