ALTER TABLE product
    ADD category VARCHAR(24) NOT NULL DEFAULT 'other',
    ADD featured BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE product_photo (
    product_id BIGINT NOT NULL,
    version INT NOT NULL,
    slot INT NOT NULL CHECK (slot BETWEEN 1 AND 4),
    image MEDIUMBLOB NOT NULL,
    PRIMARY KEY(product_id,version,slot),
    FOREIGN KEY(product_id,version) REFERENCES product_revision(product_id,version)
);
CREATE TABLE store_config (
    id INT PRIMARY KEY CHECK(id=1),
    warning_level INT NOT NULL DEFAULT 3 CHECK(warning_level BETWEEN 0 AND 999)
);
INSERT INTO store_config(id) VALUES(1);
CREATE TABLE merchant_event (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    action VARCHAR(32) NOT NULL,
    subject VARCHAR(60) NOT NULL,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
);
