-- CREATE TABLE `mr_device_tokens` (
--   `id` char(36) NOT NULL,
--   `mr_id` char(36) NOT NULL,
--   `token` varchar(512) NOT NULL,
--   `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
--   PRIMARY KEY (`id`),
--   UNIQUE KEY `uniq_mr_token` (`mr_id`,`token`),
--   KEY `idx_token` (`token`),
--   CONSTRAINT `fk_mr_device_tokens_mr` FOREIGN KEY (`mr_id`) REFERENCES `mrs` (`id`) ON DELETE CASCADE
-- ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci


CREATE TABLE `mr_device_tokens` (
  `id` int NOT NULL AUTO_INCREMENT,
  `mr_id` char(36) NOT NULL,
  `token` varchar(512) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_token` (`token`),
  KEY `idx_token` (`token`),
  KEY `idx_mr_id` (`mr_id`),
  CONSTRAINT `fk_mr_device_tokens_mr` FOREIGN KEY (`mr_id`) REFERENCES `mrs` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=12 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci