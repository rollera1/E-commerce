CREATE TABLE knowledge_sync (
    product_id BIGINT PRIMARY KEY,
    event_id BIGINT NOT NULL,
    FOREIGN KEY (product_id) REFERENCES product(id),
    FOREIGN KEY (event_id) REFERENCES catalog_event(id)
);
CREATE INDEX knowledge_events ON catalog_event(action,product_id,id);
