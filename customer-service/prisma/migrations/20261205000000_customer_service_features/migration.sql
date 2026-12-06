CREATE TABLE connection_shifts (
  id INTEGER NOT NULL AUTO_INCREMENT PRIMARY KEY,
  customer_id INTEGER NOT NULL,
  active_customer_id INTEGER NULL UNIQUE,
  address VARCHAR(255) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  state VARCHAR(30) NOT NULL DEFAULT 'submitted',
  decision_note VARCHAR(255) NULL,
  destination_branch_id INTEGER NULL,
  destination_area_id INTEGER NULL,
  destination_city VARCHAR(60) NULL,
  slot_at DATETIME(3) NULL,
  requested_slot_at DATETIME(3) NULL,
  slot_key VARCHAR(80) NULL UNIQUE,
  email_status VARCHAR(20) NULL,
  accepted_at DATETIME(3) NULL,
  inspected_at DATETIME(3) NULL,
  completed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL,
  INDEX connection_shifts_customer_id_created_at_idx (customer_id, created_at),
  CONSTRAINT connection_shifts_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE area_service_notices (
  id INTEGER NOT NULL AUTO_INCREMENT PRIMARY KEY,
  branch_id INTEGER NOT NULL,
  area_id INTEGER NULL,
  title VARCHAR(100) NOT NULL,
  message VARCHAR(500) NOT NULL,
  kind VARCHAR(20) NOT NULL,
  starts_at DATETIME(3) NOT NULL,
  estimated_restore_at DATETIME(3) NULL,
  resolved_at DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL,
  INDEX area_service_notices_branch_id_area_id_resolved_at_idx (branch_id, area_id, resolved_at)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
