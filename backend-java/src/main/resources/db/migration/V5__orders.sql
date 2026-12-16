CREATE TABLE shop_order (
 id BIGINT AUTO_INCREMENT PRIMARY KEY,
 buyer_id BIGINT NOT NULL,
 request_key CHAR(36) CHARACTER SET ascii NOT NULL,
 cart_version BIGINT NOT NULL,
 address_id CHAR(36) CHARACTER SET ascii NOT NULL,
 address_snapshot JSON NOT NULL,
 quote_hash CHAR(64) NOT NULL,
 total_minor BIGINT NOT NULL CHECK (total_minor>0),
 shipping_minor INT NOT NULL,
 currency CHAR(3) NOT NULL DEFAULT 'USD' CHECK (currency='USD'),
 status ENUM('PENDING','PAID','SHIPPED','COMPLETED','CANCELLED','EXPIRED') NOT NULL,
 created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 expires_at TIMESTAMP(6) NOT NULL,
 UNIQUE (buyer_id, request_key),
 UNIQUE (buyer_id, cart_version),
 INDEX (status, expires_at),
 FOREIGN KEY (buyer_id) REFERENCES buyer(id)
);
CREATE TABLE order_item (
 order_id BIGINT NOT NULL,
 sku VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 title VARCHAR(180) NOT NULL,
 label VARCHAR(100) NOT NULL,
 quantity INT NOT NULL CHECK (quantity BETWEEN 1 AND 99),
 price_minor BIGINT NOT NULL CHECK (price_minor>0),
 PRIMARY KEY (order_id,sku),
 FOREIGN KEY(order_id) REFERENCES shop_order(id),
 FOREIGN KEY(sku) REFERENCES inventory(sku)
);
CREATE TABLE order_event (
 id BIGINT AUTO_INCREMENT PRIMARY KEY,
 order_id BIGINT NOT NULL,
 kind VARCHAR(30) NOT NULL,
 recorded_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
 UNIQUE (order_id,kind),
 FOREIGN KEY(order_id) REFERENCES shop_order(id)
);
CREATE TABLE test_payment (
 order_id BIGINT PRIMARY KEY,
 event_id CHAR(36) NOT NULL UNIQUE,
 amount_minor BIGINT NOT NULL,
 result ENUM('SUCCESS','LATE') NOT NULL,
 FOREIGN KEY(order_id) REFERENCES shop_order(id)
);
CREATE TABLE shipment (
 order_id BIGINT PRIMARY KEY,
 tracking VARCHAR(64) NOT NULL UNIQUE,
 FOREIGN KEY(order_id) REFERENCES shop_order(id)
);
