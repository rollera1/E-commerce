CREATE TABLE cj_inventory (
    sku VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    origin ENUM('CN','US') NOT NULL,
    supply ENUM('WAREHOUSE','FACTORY') NOT NULL,
    warehouse_qty INT,
    factory_qty INT,
    synced_at DATETIME(6),
    last_error VARCHAR(64),
    due_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    lease_id CHAR(36),
    INDEX (due_at),
    FOREIGN KEY (sku) REFERENCES inventory(sku)
);
