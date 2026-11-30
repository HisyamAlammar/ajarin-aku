-- Projects (one course, e.g. "Kalkulus I") hold chapters; each chapter has one material and its concept map.
-- Rows keep their fields in `data` (the pydantic model as JSON); columns hold only what queries filter or sort on.
CREATE TABLE projects (
    id          text PRIMARY KEY,
    owner       text        NOT NULL,
    data        jsonb       NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX projects_owner_idx ON projects (owner, updated_at DESC);

CREATE TABLE chapters (
    id             text PRIMARY KEY,
    project_id     text        NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    position       integer     NOT NULL,
    data           jsonb       NOT NULL,
    material_text  text,                      -- extracted text with [hal. N] markers; the uploaded file is not kept
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chapters_project_idx ON chapters (project_id, position);

-- Every approved map is kept, so a student can see how the map changed and which version a session used.
CREATE TABLE map_versions (
    chapter_id   text        NOT NULL REFERENCES chapters (id) ON DELETE CASCADE,
    version      integer     NOT NULL,
    map          jsonb       NOT NULL,
    approved_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (chapter_id, version)
);

ALTER TABLE sessions ADD COLUMN owner text;
ALTER TABLE sessions ADD COLUMN chapter_id text REFERENCES chapters (id) ON DELETE CASCADE;
CREATE INDEX sessions_chapter_idx ON sessions (chapter_id, created_at DESC);
