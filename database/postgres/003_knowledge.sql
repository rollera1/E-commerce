BEGIN;
CREATE TABLE agent.product_knowledge (
    principal name NOT NULL DEFAULT current_user,
    product_id bigint NOT NULL,
    event_id bigint NOT NULL,
    version integer,
    title text,
    description text,
    PRIMARY KEY(principal,product_id),
    CHECK ((version IS NULL AND title IS NULL AND description IS NULL)
        OR (version>0 AND version IS NOT NULL AND title IS NOT NULL AND description IS NOT NULL))
);
CREATE TABLE agent.manual_knowledge (
    principal name NOT NULL DEFAULT current_user,
    product_id bigint NOT NULL,
    note text NOT NULL CHECK (length(note)<=1500),
    revision integer NOT NULL DEFAULT 1,
    PRIMARY KEY(principal,product_id)
);
ALTER TABLE agent.product_knowledge ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent.manual_knowledge ENABLE ROW LEVEL SECURITY;
CREATE POLICY product_scope ON agent.product_knowledge USING (principal=current_user);
CREATE POLICY manual_scope ON agent.manual_knowledge USING (principal=current_user);
GRANT SELECT,INSERT,UPDATE ON agent.product_knowledge,agent.manual_knowledge TO ec2_test_worker,ec2_preview_worker;
COMMIT;
