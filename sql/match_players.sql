CREATE TABLE `match_players` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `match_id` char(36) NOT NULL,
  `player_id` varchar(100) NOT NULL,
  `role` enum('ADMIN','TLM','SLM','FLM','MR') NOT NULL,
  `player_type` enum('ROOM_PLAYER','ROOM_PLAYER_A','ROOM_PLAYER_B','MEMBER_ACCEPTED') NOT NULL,
  `team_side` enum('A','B') DEFAULT NULL COMMENT 'Team A or B; when set, avoids hierarchy lookup for team assignment',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_match_player_type` (`match_id`, `player_id`, `player_type`),
  KEY `idx_match_id` (`match_id`),
  KEY `idx_match_players_lookup` (`match_id`, `player_id`, `role`),
  KEY `idx_player_id` (`player_id`),
  KEY `idx_role` (`role`),
  CONSTRAINT `fk_match_players_match` FOREIGN KEY (`match_id`) REFERENCES `matches` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
