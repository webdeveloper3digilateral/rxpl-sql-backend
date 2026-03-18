-- Optional: use when splitting game aggregates from mrs (see MRS_TABLE_SPLIT_RECOMMENDATION.md).
-- One row per MR; updated on every prescription upload.

CREATE TABLE mr_stats (
  mr_id CHAR(36) NOT NULL,

  total_matches INT DEFAULT 0,
  total_score INT DEFAULT 0,
  total_fours INT DEFAULT 0,
  total_sixes INT DEFAULT 0,

  best_score INT DEFAULT 0,
  tournament_best_score INT DEFAULT 0,
  odi_best_score INT DEFAULT 0,

  updated_at TIMESTAMP NOT NULL 
    DEFAULT CURRENT_TIMESTAMP 
    ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (mr_id),

  KEY idx_total_score (total_score),
  KEY idx_best_score (best_score),

  CONSTRAINT fk_mr_stats_mr 
    FOREIGN KEY (mr_id) REFERENCES mrs(id) 
    ON DELETE CASCADE
) ENGINE=InnoDB 
DEFAULT CHARSET=utf8mb4 
COLLATE=utf8mb4_0900_ai_ci;

-- Why this design (vs mr_game_stats with INT + is_match_on/current_match_id):
-- • varchar(50) matches mrs and existing controller code (no type changes in app).
-- • is_match_on, current_match_id stay on mrs so match start/end logic stays in one place.
-- • idx_total_score, idx_best_score support leaderboard / top-MR queries.
