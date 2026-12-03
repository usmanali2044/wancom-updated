CREATE TABLE customer_password_setups (
  customer_id INT NOT NULL,
  token_hash CHAR(64) NOT NULL,
  issued_at DATETIME(3) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  PRIMARY KEY (customer_id),
  UNIQUE KEY customer_password_setups_token_hash_key (token_hash),
  CONSTRAINT customer_password_setups_customer_id_fkey FOREIGN KEY (customer_id)
    REFERENCES customers(id) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
