ALTER TABLE customers MODIFY cnic VARCHAR(128) NULL, ADD COLUMN cnic_lookup CHAR(64) NULL,
  DROP INDEX customers_cnic_idx, ADD INDEX customers_cnic_lookup_idx (cnic_lookup);
ALTER TABLE connection_requests MODIFY cnic VARCHAR(128) NULL;
