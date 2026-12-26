CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE user_role AS ENUM ('citizen', 'admin', 'superadmin');
CREATE TYPE volunteer_status AS ENUM ('none', 'pending', 'approved', 'rejected');
CREATE TYPE issue_status AS ENUM ('reported', 'acknowledged', 'in_progress', 'resolved', 'rejected');
CREATE TYPE issue_severity AS ENUM ('low', 'medium', 'high');
CREATE TYPE ai_status AS ENUM ('pending', 'done', 'failed');
CREATE TYPE claim_status AS ENUM ('submitted', 'approved', 'rejected');

CREATE TABLE districts (
  id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE,
  center geography(Point, 4326) NOT NULL
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL UNIQUE,
  password_hash text NOT NULL,
  full_name text NOT NULL,
  role user_role NOT NULL DEFAULT 'citizen',
  district_id int REFERENCES districts,
  points int NOT NULL DEFAULT 0 CHECK (points >= 0),
  volunteer_status volunteer_status NOT NULL DEFAULT 'none',
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_has_district CHECK (role <> 'admin' OR district_id IS NOT NULL)
);

-- Only hashes are stored. A family is one login; replaying a used token revokes it.
CREATE TABLE refresh_tokens (
  token_hash bytea PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  family uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX ON refresh_tokens (family);

CREATE SEQUENCE issue_ref_seq START 1001;
CREATE TABLE issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE DEFAULT 'FJ-' || nextval('issue_ref_seq'),
  title text NOT NULL,
  description text NOT NULL,
  category text NOT NULL,
  severity issue_severity NOT NULL,
  status issue_status NOT NULL DEFAULT 'reported',
  location geography(Point, 4326) NOT NULL,
  district_id int NOT NULL REFERENCES districts,
  photo_key text NOT NULL,
  photo_ready boolean NOT NULL DEFAULT false,
  reporter_id uuid NOT NULL REFERENCES users,
  duplicate_of uuid REFERENCES issues ON DELETE SET NULL,
  supporters int NOT NULL DEFAULT 0,
  priority real NOT NULL DEFAULT 0,
  due_at timestamptz NOT NULL,
  resolved_at timestamptz,
  version int NOT NULL DEFAULT 1,
  ai_status ai_status NOT NULL DEFAULT 'pending',
  ai_category text,
  ai_confidence real,
  embedding vector(512),
  search tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', description), 'B')
  ) STORED,
  client_request_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reporter_id, client_request_id),
  CHECK (duplicate_of <> id)
);
CREATE INDEX issues_location_idx ON issues USING gist (location);
CREATE INDEX issues_search_idx ON issues USING gin (search);
CREATE INDEX issues_embedding_idx ON issues USING hnsw (embedding vector_cosine_ops);
CREATE INDEX issues_queue_idx ON issues (district_id, status, priority DESC);
CREATE INDEX issues_created_idx ON issues (created_at DESC);
CREATE INDEX issues_ai_pending_idx ON issues (created_at) WHERE ai_status = 'pending';

CREATE TABLE issue_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  issue_id uuid NOT NULL REFERENCES issues ON DELETE CASCADE,
  actor_id uuid REFERENCES users,
  type text NOT NULL,
  from_status issue_status,
  to_status issue_status,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON issue_events (issue_id, id);

CREATE TABLE supports (
  issue_id uuid NOT NULL REFERENCES issues ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issue_id, user_id)
);

CREATE TABLE comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id uuid NOT NULL REFERENCES issues ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON comments (issue_id, created_at);

CREATE TABLE claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id uuid NOT NULL REFERENCES issues ON DELETE CASCADE,
  volunteer_id uuid NOT NULL REFERENCES users,
  status claim_status NOT NULL DEFAULT 'submitted',
  message text NOT NULL,
  proof_key text NOT NULL,
  proof_ready boolean NOT NULL DEFAULT false,
  review_note text,
  reviewed_by uuid REFERENCES users,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- The database, not application code, guarantees one claim in review per issue.
CREATE UNIQUE INDEX one_open_claim_per_issue ON claims (issue_id) WHERE status = 'submitted';

CREATE TABLE notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  issue_id uuid NOT NULL REFERENCES issues ON DELETE CASCADE,
  message text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON notifications (user_id, id DESC);
