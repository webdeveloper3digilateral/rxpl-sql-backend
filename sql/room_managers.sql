CREATE TABLE `room_managers` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `room_id` char(36) NOT NULL,
  `manager_id` varchar(100) NOT NULL,
  `manager_type` enum('ACCEPTED','REJECTED') NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `role` enum('TLM','SLM','FLM') DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_room_manager_type` (`room_id`,`manager_id`,`manager_type`),
  KEY `idx_room_id` (`room_id`),
  KEY `idx_manager_id` (`manager_id`),
  CONSTRAINT `fk_room_managers_room` FOREIGN KEY (`room_id`) REFERENCES `rooms` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci