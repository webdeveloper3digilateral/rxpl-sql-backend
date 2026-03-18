CREATE TABLE `match_results` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `match_id` char(36) NOT NULL,
  `start_date` varchar(50) DEFAULT NULL,
  `team_a_score` varchar(50) DEFAULT NULL,
  `team_b_score` varchar(50) DEFAULT NULL,
  `winner` varchar(255) DEFAULT NULL,
  `result` varchar(255) DEFAULT NULL,
  `is_tournament` tinyint(1) DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_match_id` (`match_id`),
  KEY `idx_match_results_lookup` (`match_id`, `start_date`),
  KEY `idx_start_date` (`start_date`),
  CONSTRAINT `fk_match_results_match` FOREIGN KEY (`match_id`) REFERENCES `matches` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
