CREATE TABLE `dealer_payment_receipts` (
    `payment_id` INTEGER NOT NULL,
    `mime_type` VARCHAR(32) NOT NULL,
    `image` MEDIUMBLOB NOT NULL,
    PRIMARY KEY (`payment_id`),
    CONSTRAINT `dealer_payment_receipts_payment_id_fkey` FOREIGN KEY (`payment_id`) REFERENCES `dealer_isp_payments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
