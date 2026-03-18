CREATE TABLE `flm_login_logs` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `flm_id` char(36) NOT NULL,
  `login_timestamp` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `cnt` int DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_flm_id` (`flm_id`),
  KEY `idx_login_timestamp` (`login_timestamp`),
  CONSTRAINT `flm_login_logs_ibfk_1` FOREIGN KEY (`flm_id`) REFERENCES `flms` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci