ALTER TABLE customers ADD COLUMN radius_username VARCHAR(80) NULL, ADD UNIQUE INDEX customers_radius_username_key (radius_username), ADD UNIQUE INDEX customers_email_key (email);
