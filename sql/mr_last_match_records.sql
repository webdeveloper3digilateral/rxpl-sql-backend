CREATE TABLE `mr_last_match_records` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `mr_id` char(36) NOT NULL,
  `match_id` varchar(100) NOT NULL,
  `sequence_order` int DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_mr_id` (`mr_id`),
  KEY `idx_match_id` (`match_id`),
  KEY `idx_sequence_order` (`sequence_order`),
  CONSTRAINT `fk_mr_last_match_records_mr` FOREIGN KEY (`mr_id`) REFERENCES `mrs` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
