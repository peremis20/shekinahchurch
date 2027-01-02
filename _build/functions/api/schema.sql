-- Changes the "api" function needs on top of the existing Shekinah database. All of them only ADD things.
ALTER TABLE admins ADD COLUMN IF NOT EXISTS title text;          -- preset shown on the Team page (admin, pastor, elder, clerk, staff, editor, leader, volunteer)
ALTER TABLE admins ADD COLUMN IF NOT EXISTS perms jsonb;         -- per person changes on top of the preset; NULL means the preset as is
CREATE TABLE IF NOT EXISTS rate_events (key text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS rate_events_key_at ON rate_events (key, at);
-- Shared secret between the api and welcome functions for sending mail. Made in the database so it is never typed or shown.
INSERT INTO automation_status (key, value, updated_at) VALUES ('mail_relay_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), now()) ON CONFLICT (key) DO NOTHING;
-- Church calendar inside the admin: events and tasks.
CREATE TABLE IF NOT EXISTS cal_events (id bigserial PRIMARY KEY, title text NOT NULL, starts_on date NOT NULL, ends_on date, start_time text, end_time text, location text NOT NULL DEFAULT '', details text NOT NULL DEFAULT '', category text NOT NULL DEFAULT 'Other', is_public boolean NOT NULL DEFAULT true, created_by text, updated_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS cal_events_starts_on ON cal_events (starts_on);
ALTER TABLE cal_events ADD COLUMN IF NOT EXISTS color text;
CREATE TABLE IF NOT EXISTS cal_tasks (id bigserial PRIMARY KEY, title text NOT NULL, due_on date, assigned_to text, event_id bigint REFERENCES cal_events(id) ON DELETE SET NULL, done boolean NOT NULL DEFAULT false, notes text NOT NULL DEFAULT '', created_by text, updated_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
-- Church projects and their costs (admin Projects page, Jimmy Nov 16, 2026).
CREATE TABLE IF NOT EXISTS projects (id bigserial PRIMARY KEY, name text NOT NULL, dept text NOT NULL DEFAULT '', purpose text NOT NULL DEFAULT '', cost numeric(12,2) NOT NULL DEFAULT 0, created_by text, updated_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE projects ADD COLUMN IF NOT EXISTS actual_cost numeric(12,2) NOT NULL DEFAULT 0;  -- cost is the estimated cost
ALTER TABLE projects ADD COLUMN IF NOT EXISTS fin_sum numeric(12,2) NOT NULL DEFAULT 0;  -- part of actual_cost that came from Finance
ALTER TABLE projects ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Planned';
ALTER TABLE projects ADD COLUMN IF NOT EXISTS progress integer NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS money_type text NOT NULL DEFAULT 'Expense'; -- Expense or Income; replaces the progress box (Jimmy, Nov 30, 2026)

-- likes on Kreyol studies and blog posts (Nov 17, 2026)
CREATE TABLE IF NOT EXISTS page_likes (page text PRIMARY KEY, n integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now());

-- full name shown on the Team page and used in the invite (Nov 19, 2026)
ALTER TABLE admins ADD COLUMN IF NOT EXISTS full_name text;
ALTER TABLE admins ADD COLUMN IF NOT EXISTS suspended_at timestamptz; -- set while someone is suspended: no sign in, no sessions
ALTER TABLE cal_events ADD COLUMN IF NOT EXISTS repeat text NOT NULL DEFAULT 'none';   -- none, weekly, monthly, yearly
ALTER TABLE cal_events ADD COLUMN IF NOT EXISTS repeat_until date;
ALTER TABLE cal_events ADD COLUMN IF NOT EXISTS invitees jsonb NOT NULL DEFAULT '[]'::jsonb;  -- emails invited to the meeting
ALTER TABLE cal_events ADD COLUMN IF NOT EXISTS remind boolean NOT NULL DEFAULT false;        -- reminder emails 30, 15, 5 and 1 minute before
CREATE TABLE IF NOT EXISTS cal_reminders (event_id bigint NOT NULL REFERENCES cal_events(id) ON DELETE CASCADE, occurs_on date NOT NULL, minutes integer NOT NULL, send_at timestamptz NOT NULL, resend_id text, status text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (event_id, occurs_on, minutes));
ALTER TABLE projects ADD COLUMN IF NOT EXISTS start_on date; -- project start and end dates (Jimmy, Nov 23, 2026)
ALTER TABLE projects ADD COLUMN IF NOT EXISTS end_on date;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS approval text NOT NULL DEFAULT 'Waiting'; -- board approval: Waiting, Approved, Not approved (Jimmy, Nov 23, 2026)
ALTER TABLE projects ADD COLUMN IF NOT EXISTS approval_by text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS approval_on date;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS cal_event_id bigint REFERENCES cal_events(id) ON DELETE SET NULL; -- private calendar entry for the project dates

-- Scheduled newsletters (Nov 23, 2026). The daily trigger sends what is due and a preview two days before.
CREATE TABLE IF NOT EXISTS newsletter_queue (
  id serial PRIMARY KEY,
  send_on date NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'scheduled', -- scheduled, paused, sending, sent, deleted
  preview_to text,
  preview_sent_at timestamptz,
  sent_at timestamptz,
  sent_count int,
  broadcast_id int,
  created_by text,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS newsletter_queue_due ON newsletter_queue (status, send_on);
CREATE INDEX IF NOT EXISTS members_name_idx ON members (lower(last_name), lower(first_name), id);
-- Live database has a status check on members; Donor added Nov 27, 2026 (former members who still give).
ALTER TABLE members DROP CONSTRAINT IF EXISTS members_status_check;
ALTER TABLE members ADD CONSTRAINT members_status_check CHECK (status IN ('Member','Baptized member','Regular attender','Visitor','Inactive','Transferred out','Donor'));
ALTER TABLE members ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS member_household_skips (key text PRIMARY KEY, by text, at timestamptz NOT NULL DEFAULT now());
-- Mail cards through Lob (Nov 27, 2026): one row per card mailed (or tried) so nobody gets the same card twice in a period.
CREATE TABLE IF NOT EXISTS lob_mail (id bigserial PRIMARY KEY, member_id integer NOT NULL, card text NOT NULL, period text NOT NULL, status text NOT NULL DEFAULT 'claimed', mode text NOT NULL DEFAULT '', lob_id text, detail text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (member_id, card, period));
-- Card delivery status from Lob tracking, and checked addresses (Dec 26, 2026)
ALTER TABLE lob_mail ADD COLUMN IF NOT EXISTS track text NOT NULL DEFAULT '';
ALTER TABLE lob_mail ADD COLUMN IF NOT EXISTS track_at timestamptz;
ALTER TABLE lob_mail ADD COLUMN IF NOT EXISTS cost numeric(8,3);
CREATE TABLE IF NOT EXISTS lob_nomail (member_id integer PRIMARY KEY, added_by text NOT NULL DEFAULT '', added_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS gx_rules (id serial PRIMARY KEY, a_email text NOT NULL, b_email text NOT NULL, a_name text NOT NULL DEFAULT '', b_name text NOT NULL DEFAULT '', created_by text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS gx_rules_pair ON gx_rules (least(a_email, b_email), greatest(a_email, b_email));
CREATE TABLE IF NOT EXISTS lob_addr (member_id integer PRIMARY KEY, addr text NOT NULL, result text NOT NULL, fixed text NOT NULL DEFAULT '', checked_at timestamptz NOT NULL DEFAULT now());

-- RSVP (Nov 27, 2026): events made in Admin > RSVP, answered from a QR code. One answer per email per event.
CREATE TABLE IF NOT EXISTS rsvp_events (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, title text NOT NULL, starts_on date NOT NULL,
  start_time text NOT NULL DEFAULT '', location text NOT NULL DEFAULT '', description text NOT NULL DEFAULT '',
  closed boolean NOT NULL DEFAULT false, created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS rsvps (
  id serial PRIMARY KEY, event_id int NOT NULL REFERENCES rsvp_events(id) ON DELETE CASCADE, name text NOT NULL, email text NOT NULL,
  guests int NOT NULL DEFAULT 1 CHECK (guests BETWEEN 1 AND 50), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, email));
ALTER TABLE rsvps ADD COLUMN IF NOT EXISTS coming boolean NOT NULL DEFAULT true; -- false: they said they cannot come

-- Member update form (Nov 28, 2026): answers from shekinahsda.org/update wait here until the team approves them.
CREATE TABLE IF NOT EXISTS member_updates (id serial PRIMARY KEY, data jsonb NOT NULL, status text NOT NULL DEFAULT 'new',
  created_at timestamptz NOT NULL DEFAULT now(), reviewed_by text, reviewed_at timestamptz, result jsonb);
CREATE INDEX IF NOT EXISTS member_updates_new_idx ON member_updates (created_at) WHERE status = 'new';

-- Church programs: two months ahead and board approval (Nov 29, 2026)
ALTER TABLE cal_events ADD COLUMN IF NOT EXISTS is_program boolean NOT NULL DEFAULT false;
ALTER TABLE cal_events ADD COLUMN IF NOT EXISTS approval text NOT NULL DEFAULT '';   -- '', Waiting, Approved, Not approved
ALTER TABLE cal_events ADD COLUMN IF NOT EXISTS approval_by text;
ALTER TABLE cal_events ADD COLUMN IF NOT EXISTS approval_on date;

-- Orders (Jimmy, Nov 29, 2026): T-shirts and other church orders. Admin > Manage > Orders; people order at /order/?i=<code>.
-- An order's "needed on" date follows the two month rule like church programs; an admin (team_manage) can override it for emergencies.
CREATE TABLE IF NOT EXISTS order_items (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, prefix text NOT NULL, title text NOT NULL, description text NOT NULL DEFAULT '',
  price_cents int NOT NULL DEFAULT 0 CHECK (price_cents BETWEEN 0 AND 10000000), sizes text NOT NULL DEFAULT '', ask_names boolean NOT NULL DEFAULT false,
  deadline date NOT NULL, needed_on date NOT NULL, lead_override boolean NOT NULL DEFAULT false, override_reason text NOT NULL DEFAULT '', override_by text,
  zelle text NOT NULL DEFAULT '', cashapp text NOT NULL DEFAULT '', closed boolean NOT NULL DEFAULT false,
  created_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
-- Giving causes (Jimmy, Nov 30, 2026: a hub with many giving projects). A cause is an order_items row with kind 'gift':
-- the giver picks the amount, gets a code for the Zelle or Cash App memo, and payments match the same way as orders.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'order';
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS goal_cents bigint;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS goal_projects boolean NOT NULL DEFAULT false; -- goal = approved expense projects not completed
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS sort integer NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS orders (
  id serial PRIMARY KEY, item_id int NOT NULL REFERENCES order_items(id) ON DELETE CASCADE, code text NOT NULL UNIQUE,
  name text NOT NULL, email text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '', lines jsonb NOT NULL DEFAULT '[]', qty int NOT NULL DEFAULT 0,
  total_cents int NOT NULL DEFAULT 0, paid_cents int NOT NULL DEFAULT 0, status text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','paid','cancelled')),
  paid_via text NOT NULL DEFAULT '', paid_at timestamptz, picked_up boolean NOT NULL DEFAULT false, note text NOT NULL DEFAULT '', added_by text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS orders_item_idx ON orders (item_id, created_at);
-- Any kind of order (Nov 29, 2026): name the choice (Size, Color, Meal), rename the per item question, and an optional limit.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS choice_label text NOT NULL DEFAULT 'Size';
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS name_label text NOT NULL DEFAULT 'Name on it';
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS stock int;
-- Payment alerts read from info@shekinahsda.org (Chase Zelle and Cash App emails) by a Google Apps Script.
CREATE TABLE IF NOT EXISTS order_payments (
  id serial PRIMARY KEY, msg_id text NOT NULL UNIQUE, source text NOT NULL, amount_cents int NOT NULL DEFAULT 0, payer text NOT NULL DEFAULT '',
  code text NOT NULL DEFAULT '', excerpt text NOT NULL DEFAULT '', received_at timestamptz, order_id int REFERENCES orders(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'review' CHECK (status IN ('matched','review','ignored')), note text NOT NULL DEFAULT '', resolved_by text,
  created_at timestamptz NOT NULL DEFAULT now());

-- Meetings (Jimmy, Nov 29, 2026): business meetings and church board meetings. Admin > Manage > Meetings, "meetings" permission.
CREATE TABLE IF NOT EXISTS meetings (
  id serial PRIMARY KEY, kind text NOT NULL DEFAULT 'business' CHECK (kind IN ('business','board')), title text NOT NULL, meet_on date NOT NULL,
  start_time text NOT NULL DEFAULT '', location text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','held','cancelled')),
  agenda jsonb NOT NULL DEFAULT '[]', attendees jsonb NOT NULL DEFAULT '[]', quorum int, minutes text NOT NULL DEFAULT '',
  minutes_status text NOT NULL DEFAULT 'draft' CHECK (minutes_status IN ('draft','approved')), approved_on date, approved_by text,
  links jsonb NOT NULL DEFAULT '[]', created_by text, updated_by text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS meetings_on_idx ON meetings (meet_on);
CREATE TABLE IF NOT EXISTS meeting_motions (
  id serial PRIMARY KEY, meeting_id int NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, sort int NOT NULL DEFAULT 0, text text NOT NULL,
  moved_by text NOT NULL DEFAULT '', seconded_by text NOT NULL DEFAULT '', yes int, no int, abstain int,
  result text NOT NULL DEFAULT 'passed' CHECK (result IN ('passed','failed','tabled','withdrawn')), created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS meeting_motions_idx ON meeting_motions (meeting_id);
CREATE TABLE IF NOT EXISTS meeting_actions (
  id serial PRIMARY KEY, meeting_id int NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, task text NOT NULL, owner text NOT NULL DEFAULT '',
  due_on date, done boolean NOT NULL DEFAULT false, done_at timestamptz, done_by text, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS meeting_actions_idx ON meeting_actions (meeting_id, done);

-- Project attachments (Nov 29, 2026): quotes, receipts, photos. 4 MB each, 20 per project, removed with the project.
CREATE TABLE IF NOT EXISTS project_files (
  id bigserial PRIMARY KEY, project_id bigint NOT NULL REFERENCES projects(id) ON DELETE CASCADE, name text NOT NULL, type text NOT NULL,
  size int NOT NULL, data bytea NOT NULL, added_by text, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS project_files_idx ON project_files (project_id);

-- Secret Angel gift exchange (Dec 18, 2026). receiver_id is set by the draw: the person this one gives to.
CREATE TABLE IF NOT EXISTS gx_exchanges (
  id serial PRIMARY KEY, title text NOT NULL, price_cents int NOT NULL DEFAULT 2500, event_date date, signup_until date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','drawn')), created_by text, created_at timestamptz NOT NULL DEFAULT now(), drawn_at timestamptz);
ALTER TABLE gx_exchanges ADD COLUMN IF NOT EXISTS price_min_cents int;
ALTER TABLE gx_exchanges ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE TABLE IF NOT EXISTS gx_people (
  id serial PRIMARY KEY, exchange_id int NOT NULL REFERENCES gx_exchanges(id) ON DELETE CASCADE, name text NOT NULL, email text NOT NULL,
  wish text NOT NULL DEFAULT '', token_hash text NOT NULL UNIQUE, receiver_id int REFERENCES gx_people(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now());
-- One sign up per name per email, so a parent can sign up several kids with one email.
ALTER TABLE gx_people ADD COLUMN IF NOT EXISTS welcome_pending boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS gx_people_once ON gx_people (exchange_id, lower(email), lower(name));
CREATE TABLE IF NOT EXISTS gx_notes (
  id serial PRIMARY KEY, exchange_id int NOT NULL REFERENCES gx_exchanges(id) ON DELETE CASCADE, from_id int NOT NULL REFERENCES gx_people(id) ON DELETE CASCADE,
  to_id int NOT NULL REFERENCES gx_people(id) ON DELETE CASCADE, kind text NOT NULL CHECK (kind IN ('thanks','angel')), body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

-- Member requests (Dec 23, 2026): invited members sign in on /my/ with an email code, ask for refunds and suggest events.
CREATE TABLE IF NOT EXISTS mb_members (email text PRIMARY KEY, full_name text NOT NULL, phone text NOT NULL DEFAULT '', added_by text, created_at timestamptz NOT NULL DEFAULT now(), last_login timestamptz, removed_at timestamptz);
CREATE TABLE IF NOT EXISTS mb_codes (email text PRIMARY KEY, code_hash text NOT NULL, expires_at timestamptz NOT NULL, attempts int NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS mb_sessions (token_hash text PRIMARY KEY, email text NOT NULL REFERENCES mb_members(email) ON DELETE CASCADE, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS mb_refunds (id bigserial PRIMARY KEY, email text NOT NULL, name text NOT NULL, amount numeric(12,2) NOT NULL, purpose text NOT NULL, dept text NOT NULL DEFAULT 'Other', spent_on date,
  status text NOT NULL DEFAULT 'Sent' CHECK (status IN ('Sent','Approved','Declined','Paid')), note text NOT NULL DEFAULT '', receipt_name text, receipt_type text, receipt bytea,
  decided_by text, decided_at timestamptz, paid_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS mb_refunds_email ON mb_refunds (email);
CREATE TABLE IF NOT EXISTS mb_suggestions (id bigserial PRIMARY KEY, email text NOT NULL, name text NOT NULL, title text NOT NULL, starts_on date NOT NULL, start_time text, end_time text,
  location text NOT NULL DEFAULT '', details text NOT NULL DEFAULT '', status text NOT NULL DEFAULT 'Waiting' CHECK (status IN ('Waiting','Approved','Declined')), note text NOT NULL DEFAULT '',
  event_id bigint REFERENCES cal_events(id) ON DELETE SET NULL, decided_by text, decided_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS mb_outbox (id serial PRIMARY KEY, send_at timestamptz NOT NULL, msg jsonb NOT NULL, sent_at timestamptz, result text, created_at timestamptz NOT NULL DEFAULT now());

-- Extra access outside the Team page roles (Asset Library). Kept apart so a Team page save never wipes it.
CREATE TABLE IF NOT EXISTS admin_extra (email text PRIMARY KEY, cards boolean NOT NULL DEFAULT false, updated_by text, updated_at timestamptz DEFAULT now());

-- Finance (Jan 1, 2027): money in and out, departments, budgets, requests, receipts. Entries are voided, never deleted.
ALTER TABLE admin_extra ADD COLUMN IF NOT EXISTS fin_view boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS fin_depts (id serial PRIMARY KEY, name text NOT NULL UNIQUE, leaders text[] NOT NULL DEFAULT '{}', active boolean NOT NULL DEFAULT true, sort int NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS fin_budgets (dept_id int NOT NULL REFERENCES fin_depts(id), year int NOT NULL, cents bigint NOT NULL DEFAULT 0, PRIMARY KEY (dept_id, year));
CREATE TABLE IF NOT EXISTS fin_requests (id bigserial PRIMARY KEY, dept_id int NOT NULL REFERENCES fin_depts(id), amount_cents bigint NOT NULL CHECK (amount_cents > 0), reason text NOT NULL,
  needed_by date, requested_by text NOT NULL, requested_name text, project_id bigint, status text NOT NULL DEFAULT 'Waiting', note text, decided_by text, decided_at timestamptz,
  paid_at timestamptz, entry_id bigint, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS fin_entries (id bigserial PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('gift','other_in','expense','payout','refund','conference')), fund text,
  amount_cents bigint NOT NULL CHECK (amount_cents > 0), on_date date NOT NULL, member_id int, person text, method text, ref text, dept_id int REFERENCES fin_depts(id), note text,
  request_id bigint, mb_refund_id bigint, project_id bigint, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), voided_at timestamptz, voided_by text, void_reason text);
CREATE INDEX IF NOT EXISTS fin_entries_date ON fin_entries (on_date);
CREATE INDEX IF NOT EXISTS fin_entries_member ON fin_entries (member_id);
CREATE INDEX IF NOT EXISTS fin_entries_dept ON fin_entries (dept_id);
CREATE INDEX IF NOT EXISTS fin_entries_project ON fin_entries (project_id);
CREATE TABLE IF NOT EXISTS fin_receipts (entry_id bigint PRIMARY KEY REFERENCES fin_entries(id), name text, type text, data bytea NOT NULL);
