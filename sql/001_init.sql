CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE documents (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  path            text NOT NULL UNIQUE,
  title           text NOT NULL,
  content_hash    text NOT NULL,
  embedding_model text NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE chunks (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id bigint NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  position    integer NOT NULL,
  heading     text NOT NULL,
  content     text NOT NULL,
  embedding   vector(768) NOT NULL,
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', heading || ' ' || content)) STORED,
  UNIQUE (document_id, position)
);

-- Approximate nearest-neighbour search by cosine distance.
CREATE INDEX chunks_embedding_hnsw ON chunks USING hnsw (embedding vector_cosine_ops);
-- Full-text search for exact words: addresses, unit numbers, vendor names.
CREATE INDEX chunks_tsv_gin ON chunks USING gin (tsv);

CREATE TABLE pending_actions (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('email', 'sms')),
  recipient    text NOT NULL,
  subject      text NOT NULL DEFAULT '',
  body         text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'rejected')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_at   timestamptz,
  decided_by   text
);

CREATE INDEX pending_actions_open ON pending_actions (requested_at) WHERE status = 'pending';

-- Stand-in for a real email/SMS provider. UNIQUE means one action is delivered at most once.
CREATE TABLE outbox (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action_id    bigint NOT NULL UNIQUE REFERENCES pending_actions(id),
  delivered_at timestamptz NOT NULL DEFAULT now()
);
