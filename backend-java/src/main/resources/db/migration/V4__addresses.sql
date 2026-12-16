CREATE TABLE buyer_address (
    buyer_id BIGINT NOT NULL,
    id CHAR(36) CHARACTER SET ascii NOT NULL,
    recipient VARCHAR(100) NOT NULL,
    street VARCHAR(140) NOT NULL,
    unit VARCHAR(64) NOT NULL,
    city VARCHAR(80) NOT NULL,
    state CHAR(2) NOT NULL,
    zip VARCHAR(10) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (buyer_id, id),
    FOREIGN KEY (buyer_id) REFERENCES buyer(id)
);
ALTER TABLE product ADD CONSTRAINT usd_only CHECK (currency='USD');
