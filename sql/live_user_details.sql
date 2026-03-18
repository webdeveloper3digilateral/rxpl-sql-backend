CREATE TABLE `live_user_details` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `live_user_id` char(36) NOT NULL,
  `mr_id` varchar(100) DEFAULT NULL,
  `mr_name` varchar(255) DEFAULT NULL,
  `team_name` varchar(255) DEFAULT NULL,
  `user_type` enum('MR','FLM','SLM','TLM','ADMIN') DEFAULT NULL,
  `hq` varchar(100) DEFAULT NULL,
  `region` varchar(100) DEFAULT NULL,
  `zone` varchar(100) DEFAULT NULL,
  `date_of_live` varchar(50) DEFAULT NULL,
  `time_of_live` varchar(50) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_live_user_id` (`live_user_id`),
  KEY `idx_mr_id` (`mr_id`),
  KEY `idx_date_of_live` (`date_of_live`),
  CONSTRAINT `fk_live_user_details_live_user` FOREIGN KEY (`live_user_id`) REFERENCES `live_users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
