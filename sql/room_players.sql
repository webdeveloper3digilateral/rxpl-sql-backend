CREATE TABLE `room_players` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `room_id` char(36) NOT NULL,
  `player_id` varchar(100) NOT NULL,
  `role` enum('ADMIN','TLM','SLM','FLM','MR') NOT NULL,
  `player_type` enum('ALLOWED_MEMBER','PLAYER','MEMBER_ACCEPTED') NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_room_player_type` (`room_id`, `player_id`, `player_type`),
  KEY `idx_room_id` (`room_id`),
  KEY `idx_player_id` (`player_id`),
  KEY `idx_role` (`role`),
  CONSTRAINT `fk_room_players_room` FOREIGN KEY (`room_id`) REFERENCES `rooms` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
