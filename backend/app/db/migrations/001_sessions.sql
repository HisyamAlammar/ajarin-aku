-- Teaching sessions. `state` holds the whole SessionState as JSON; `version` makes saves optimistic:
-- a save only succeeds when nobody else saved in between.
CREATE TABLE sessions (
    id          text PRIMARY KEY,
    topic_id    text        NOT NULL,
    state       jsonb       NOT NULL,
    version     integer     NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- One row per teaching turn: what the student wrote, what Bobo answered, the verdicts,
-- which provider answered and the token usage (for cost per session).
CREATE TABLE turns (
    session_id  text        NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    number      integer     NOT NULL,
    record      jsonb       NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (session_id, number)
);

CREATE INDEX sessions_created_at_idx ON sessions (created_at);
