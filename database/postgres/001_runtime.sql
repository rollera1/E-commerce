BEGIN;
CREATE SCHEMA agent;
CREATE TABLE agent.run (
    id UUID PRIMARY KEY,
    kind VARCHAR(32) NOT NULL CHECK (kind IN ('selection', 'copy_seo', 'support')),
    request_key VARCHAR(128) NOT NULL CHECK (length(trim(request_key)) > 0),
    state VARCHAR(16) NOT NULL DEFAULT 'queued'
        CHECK (state IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    attempt INTEGER NOT NULL DEFAULT 0 CHECK (attempt >= 0),
    lease_token UUID,
    lease_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (kind, request_key),
    CHECK ((state = 'running' AND lease_token IS NOT NULL AND lease_until IS NOT NULL)
        OR (state <> 'running' AND lease_token IS NULL AND lease_until IS NULL))
);
CREATE INDEX run_claim ON agent.run (state, created_at);
CREATE TABLE agent.step (
    run_id UUID NOT NULL REFERENCES agent.run(id),
    sequence_number INTEGER NOT NULL CHECK (sequence_number > 0),
    tool_name VARCHAR(64) NOT NULL,
    outcome VARCHAR(32) NOT NULL,
    duration_ms BIGINT NOT NULL CHECK (duration_ms >= 0),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (run_id, sequence_number)
);
COMMIT;
