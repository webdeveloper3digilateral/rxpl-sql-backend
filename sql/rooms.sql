CREATE TABLE `rooms` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `room_id` varchar(100) NOT NULL,
  `creator_role` enum('ADMIN','TLM','SLM','FLM','MR') DEFAULT NULL,
  `team_name` varchar(255) DEFAULT NULL,
  `creator_id` char(36) DEFAULT NULL,
  `challenge_date` varchar(50) DEFAULT NULL,
  `challenge_end_date` varchar(50) DEFAULT NULL,
  `max_accepts` varchar(50) DEFAULT NULL,
  `status` tinyint(1) DEFAULT '1',
  `is_tournament` tinyint(1) DEFAULT '0',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_room_id` (`room_id`),
  KEY `idx_creator_id` (`creator_id`),
  KEY `idx_team_name` (`team_name`),
  KEY `idx_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
