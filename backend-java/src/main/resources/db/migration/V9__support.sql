CREATE TABLE support_thread (
    id CHAR(36) CHARACTER SET ascii PRIMARY KEY,
    buyer_id BIGINT NOT NULL,
    product_id BIGINT NOT NULL,
    state ENUM('BOT','WAITING','HUMAN') NOT NULL DEFAULT 'BOT',
    updated_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE (buyer_id, product_id),
    FOREIGN KEY (buyer_id) REFERENCES buyer(id),
    FOREIGN KEY (product_id) REFERENCES product(id)
);
CREATE TABLE support_message (
    id BIGINT PRIMARY KEY AUTO_INCREMENT,
    thread_id CHAR(36) CHARACTER SET ascii NOT NULL,
    request_id CHAR(36) CHARACTER SET ascii NOT NULL,
    sender ENUM('BUYER','BOT','MERCHANT') NOT NULL,
    body TEXT NOT NULL,
    evidence VARCHAR(300),
    created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE (thread_id,request_id,sender),
    FOREIGN KEY (thread_id) REFERENCES support_thread(id)
);
