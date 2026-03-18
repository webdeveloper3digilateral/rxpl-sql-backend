CREATE TABLE `weekly_match_results` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `week_number` int DEFAULT NULL,
  `year` int DEFAULT NULL,
  `week_start_date` varchar(50) DEFAULT NULL,
  `week_end_date` varchar(50) DEFAULT NULL,
  `display_start_date` varchar(50) DEFAULT NULL,
  `display_end_date` varchar(50) DEFAULT NULL,
  `is_active` tinyint(1) DEFAULT '1',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_week_number_year` (`week_number`, `year`),
  KEY `idx_is_active` (`is_active`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
