BEGIN;
CREATE ROLE ec2_test_worker LOGIN;
CREATE ROLE ec2_preview_worker LOGIN;
ALTER TABLE agent.run
    ADD COLUMN principal name NOT NULL DEFAULT current_user,
    ADD COLUMN payload jsonb,
    ADD COLUMN checkpoint jsonb,
    ADD COLUMN report jsonb,
    ADD COLUMN pending_tool text,
    DROP CONSTRAINT run_kind_request_key_key,
    ADD UNIQUE(principal, kind, request_key);
ALTER TABLE agent.run ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent.step ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_runs ON agent.run USING (principal=current_user) WITH CHECK (principal=current_user);
CREATE POLICY own_steps ON agent.step USING (EXISTS (SELECT 1 FROM agent.run WHERE id=run_id));
GRANT USAGE ON SCHEMA agent TO ec2_test_worker, ec2_preview_worker;
GRANT SELECT, INSERT, UPDATE ON agent.run TO ec2_test_worker, ec2_preview_worker;
GRANT SELECT, INSERT ON agent.step TO ec2_test_worker, ec2_preview_worker;
COMMIT;
