CREATE TABLE `company_user_restrict` (
  `id` int NOT NULL AUTO_INCREMENT,
  `company_id` int NOT NULL,
  `field_name` varchar(100) NOT NULL,
  `is_allowed` tinyint(1) NOT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `company_id` (`company_id`,`field_name`),
  CONSTRAINT `company_user_restrict_ibfk_1` FOREIGN KEY (`company_id`) REFERENCES `company_restrict` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci