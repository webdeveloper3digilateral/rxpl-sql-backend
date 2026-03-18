CREATE TABLE `slm_login_logs` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `slm_id` char(36) NOT NULL,
  `login_timestamp` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `cnt` int DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_slm_id` (`slm_id`),
  KEY `idx_login_timestamp` (`login_timestamp`),
  CONSTRAINT `slm_login_logs_ibfk_1` FOREIGN KEY (`slm_id`) REFERENCES `slms` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci