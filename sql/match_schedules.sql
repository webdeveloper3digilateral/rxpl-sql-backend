CREATE TABLE `match_schedules` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `set_match_duration_before` varchar(50) DEFAULT NULL,
  `modified_date` varchar(50) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;


INSERT INTO match_schedules 
(set_match_duration_before, modified_date)
VALUES 
('0', DATE_FORMAT(NOW(), '%d-%m-%Y'));