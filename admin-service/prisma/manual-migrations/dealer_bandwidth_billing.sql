-- AlterTable
ALTER TABLE `dealer_isp_payments` ADD COLUMN `bandwidth_bill_id` INTEGER NULL;

-- CreateTable
CREATE TABLE `dealer_bandwidth_requests` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `dealer_id` INTEGER NOT NULL,
    `mbps` INTEGER NOT NULL,
    `unit_rate` DECIMAL(12, 2) NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
    `effective_month` CHAR(7) NULL,
    `note` VARCHAR(400) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `reviewed_at` DATETIME(3) NULL,

    INDEX `dealer_bandwidth_requests_dealer_id_status_idx`(`dealer_id`, `status`),
    UNIQUE INDEX `dealer_bandwidth_requests_dealer_id_effective_month_key`(`dealer_id`, `effective_month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `dealer_bandwidth_bills` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `dealer_id` INTEGER NOT NULL,
    `month` CHAR(7) NOT NULL,
    `mbps` INTEGER NOT NULL,
    `unit_rate` DECIMAL(12, 2) NOT NULL,
    `amount` DECIMAL(12, 2) NOT NULL,
    `paid_amount` DECIMAL(12, 2) NOT NULL DEFAULT 0,
    `due_date` DATE NOT NULL,

    UNIQUE INDEX `dealer_bandwidth_bills_dealer_id_month_key`(`dealer_id`, `month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `dealer_isp_payments` ADD CONSTRAINT `dealer_isp_payments_bandwidth_bill_id_fkey` FOREIGN KEY (`bandwidth_bill_id`) REFERENCES `dealer_bandwidth_bills`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dealer_bandwidth_requests` ADD CONSTRAINT `dealer_bandwidth_requests_dealer_id_fkey` FOREIGN KEY (`dealer_id`) REFERENCES `dealers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `dealer_bandwidth_bills` ADD CONSTRAINT `dealer_bandwidth_bills_dealer_id_fkey` FOREIGN KEY (`dealer_id`) REFERENCES `dealers`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
