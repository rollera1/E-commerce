CREATE TABLE product (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    source_key VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    currency CHAR(3) NOT NULL,
    latest INT NOT NULL DEFAULT 0,
    published INT,
    CHECK (published IS NULL OR published BETWEEN 1 AND latest)
);

CREATE TABLE product_revision (
    product_id BIGINT NOT NULL,
    version INT NOT NULL,
    generation_key VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    title VARCHAR(180) NOT NULL,
    description TEXT NOT NULL,
    image MEDIUMBLOB NOT NULL,
    state ENUM('DRAFT','APPROVED','LIVE','RETIRED') NOT NULL DEFAULT 'DRAFT',
    PRIMARY KEY (product_id, version),
    UNIQUE (product_id, generation_key),
    FOREIGN KEY (product_id) REFERENCES product(id)
);

CREATE TABLE inventory (
    sku VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    product_id BIGINT NOT NULL,
    on_hand INT NOT NULL,
    reserved INT NOT NULL DEFAULT 0,
    stock_version BIGINT NOT NULL DEFAULT 1,
    CHECK (reserved >= 0 AND on_hand >= reserved),
    UNIQUE (product_id, sku),
    FOREIGN KEY (product_id) REFERENCES product(id)
);

CREATE TABLE product_variant (
    product_id BIGINT NOT NULL,
    version INT NOT NULL,
    sku VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    label VARCHAR(100) NOT NULL,
    price_minor BIGINT NOT NULL CHECK (price_minor BETWEEN 1 AND 999999999),
    initial_stock INT NOT NULL CHECK (initial_stock >= 0),
    PRIMARY KEY (product_id, version, sku),
    FOREIGN KEY (product_id, version) REFERENCES product_revision(product_id, version),
    FOREIGN KEY (product_id, sku) REFERENCES inventory(product_id, sku)
);

CREATE TABLE catalog_event (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    product_id BIGINT NOT NULL,
    version INT NOT NULL,
    action VARCHAR(20) NOT NULL,
    sku VARCHAR(64),
    quantity INT,
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    FOREIGN KEY (product_id, version) REFERENCES product_revision(product_id, version)
);
