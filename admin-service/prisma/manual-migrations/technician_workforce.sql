-- DropForeignKey
ALTER TABLE `technician_jobs` DROP FOREIGN KEY `technician_jobs_technician_id_fkey`;

-- AlterTable
ALTER TABLE `branches` ADD COLUMN `holidays` JSON NULL,
    ADD COLUMN `working_days` JSON NULL;

-- AlterTable
ALTER TABLE `staff_users` ADD COLUMN `must_change_password` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `password_reset_expires_at` DATETIME(3) NULL,
    ADD COLUMN `password_reset_hash` VARCHAR(64) NULL,
    ADD COLUMN `temporary_password_expires_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `technician_jobs` ADD COLUMN `approved_at` DATETIME(3) NULL,
    ADD COLUMN `approved_by` INTEGER NULL,
    ADD COLUMN `area_id` INTEGER NULL,
    ADD COLUMN `assignment_reason` VARCHAR(300) NULL,
    ADD COLUMN `blocker` TEXT NULL,
    ADD COLUMN `branch_id` INTEGER NULL,
    ADD COLUMN `connection_id` VARCHAR(36) NULL,
    ADD COLUMN `customer_name` VARCHAR(120) NULL,
    ADD COLUMN `customer_phone` VARCHAR(30) NULL,
    ADD COLUMN `equipment` TEXT NULL,
    ADD COLUMN `evidence` JSON NULL,
    ADD COLUMN `latitude` DOUBLE NULL,
    ADD COLUMN `longitude` DOUBLE NULL,
    ADD COLUMN `queue_reason` VARCHAR(200) NULL,
    ADD COLUMN `revision` INTEGER NOT NULL DEFAULT 0,
    MODIFY `technician_id` INTEGER NULL;

-- AlterTable
ALTER TABLE `technicians` ADD COLUMN `address` TEXT NULL,
    ADD COLUMN `branch_id` INTEGER NULL,
    ADD COLUMN `cnic` VARCHAR(20) NULL,
    ADD COLUMN `emergency_contact` VARCHAR(200) NULL,
    ADD COLUMN `employment_status` VARCHAR(20) NOT NULL DEFAULT 'active',
    ADD COLUMN `joined_at` DATE NULL,
    ADD COLUMN `manager_id` INTEGER NULL,
    ADD COLUMN `photo` MEDIUMTEXT NULL,
    ADD COLUMN `terminated_at` DATETIME(3) NULL,
    ADD COLUMN `termination_reason` TEXT NULL,
    MODIFY `max_jobs_per_day` INTEGER NOT NULL DEFAULT 3;

-- CreateTable
CREATE TABLE `technician_job_events` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `job_id` INTEGER NOT NULL,
    `actor_id` INTEGER NULL,
    `action` VARCHAR(40) NOT NULL,
    `detail` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `technician_job_events_job_id_created_at_idx`(`job_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `technician_leaves` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `technician_id` INTEGER NOT NULL,
    `branch_id` INTEGER NOT NULL,
    `manager_id` INTEGER NOT NULL,
    `start_date` DATE NOT NULL,
    `end_date` DATE NOT NULL,
    `reason` TEXT NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'pending',
    `response` TEXT NULL,
    `reviewed_by` INTEGER NULL,
    `reviewed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `technician_leaves_technician_id_status_start_date_end_date_idx`(`technician_id`, `status`, `start_date`, `end_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `technician_messages` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `technician_id` INTEGER NOT NULL,
    `branch_id` INTEGER NOT NULL,
    `manager_id` INTEGER NOT NULL,
    `sender_id` INTEGER NOT NULL,
    `job_id` INTEGER NULL,
    `text` TEXT NOT NULL,
    `attachments` JSON NULL,
    `read_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `technician_messages_technician_id_manager_id_created_at_idx`(`technician_id`, `manager_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE UNIQUE INDEX `staff_users_password_reset_hash_key` ON `staff_users`(`password_reset_hash`);

-- CreateIndex
CREATE UNIQUE INDEX `technician_jobs_connection_id_key` ON `technician_jobs`(`connection_id`);

-- AddForeignKey
ALTER TABLE `technician_jobs` ADD CONSTRAINT `technician_jobs_technician_id_fkey` FOREIGN KEY (`technician_id`) REFERENCES `technicians`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technician_job_events` ADD CONSTRAINT `technician_job_events_job_id_fkey` FOREIGN KEY (`job_id`) REFERENCES `technician_jobs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technician_leaves` ADD CONSTRAINT `technician_leaves_technician_id_fkey` FOREIGN KEY (`technician_id`) REFERENCES `technicians`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technician_messages` ADD CONSTRAINT `technician_messages_technician_id_fkey` FOREIGN KEY (`technician_id`) REFERENCES `technicians`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Scheduled termination fields (new nullable columns; no existing values changed).
ALTER TABLE `technicians` ADD COLUMN `termination_effective_date` DATE NULL,
    ADD COLUMN `termination_requested_by` INTEGER NULL;
