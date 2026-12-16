CREATE TABLE buyer (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    handle VARCHAR(40) CHARACTER SET ascii NOT NULL UNIQUE,
    salt BINARY(16) NOT NULL,
    digest BINARY(32) NOT NULL,
    cart_version BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE buyer_session (
    token_hash BINARY(32) PRIMARY KEY,
    buyer_id BIGINT NOT NULL,
    expires_at TIMESTAMP NOT NULL,
    INDEX (expires_at),
    FOREIGN KEY (buyer_id) REFERENCES buyer(id)
);

CREATE TABLE cart_line (
    buyer_id BIGINT NOT NULL,
    sku VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    quantity INT NOT NULL CHECK (quantity BETWEEN 1 AND 99),
    PRIMARY KEY (buyer_id, sku),
    FOREIGN KEY (buyer_id) REFERENCES buyer(id),
    FOREIGN KEY (sku) REFERENCES inventory(sku)
);
