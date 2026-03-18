CREATE TABLE `popups` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `popup_img` varchar(500) DEFAULT NULL,
  `popup_text` text,
  `popup_status` varchar(50) DEFAULT NULL,
  `modified_date` varchar(50) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_popup_status` (`popup_status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
