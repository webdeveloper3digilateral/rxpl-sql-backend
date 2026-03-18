# Should `match_players` table have a `role` field?

## Current Situation

### `match_players` table:
- `player_id` (varchar(100)) - **No FK constraint**
- `player_type` (enum: ROOM_PLAYER, ROOM_PLAYER_A, ROOM_PLAYER_B, MEMBER_ACCEPTED)
- **No `role` field**

### Problem:
`player_id` could be:
- MR UUID (most common - actual players)
- TLM UUID (in membersAccepted)
- SLM UUID (in membersAccepted)  
- FLM UUID (in membersAccepted)
- Admin UUID (rare, but possible)

**Without `role`, to determine user type you need to:**
```sql
-- Inefficient: Check all tables
SELECT 'MR' as role FROM mrs WHERE id = ?
UNION ALL
SELECT 'TLM' FROM tlms WHERE id = ?
UNION ALL  
SELECT 'SLM' FROM slms WHERE id = ?
UNION ALL
SELECT 'FLM' FROM flms WHERE id = ?
```

## MongoDB Analysis

From code analysis:
- **`roomPlayers`, `roomPlayersA`, `roomPlayersB`**: Contain **MR IDs only** (mr._id.toString())
- **`membersAccepted`**: Contains **TLM/SLM/FLM IDs** (managers who accepted)

So in `match_players`:
- `player_type = 'ROOM_PLAYER'/'ROOM_PLAYER_A'/'ROOM_PLAYER_B'` → Usually **MR**
- `player_type = 'MEMBER_ACCEPTED'` → Could be **TLM/SLM/FLM**

## Recommendation: **YES, ADD `role` FIELD**

### Benefits:

1. **Performance**: Fast queries without checking all tables
   ```sql
   -- With role field:
   SELECT * FROM match_players WHERE match_id = ? AND role = 'MR';
   
   -- Without role field (inefficient):
   SELECT mp.* FROM match_players mp
   INNER JOIN mrs m ON mp.player_id = m.id
   WHERE mp.match_id = ?;
   ```

2. **Query Simplicity**: Easy filtering by role
   ```sql
   -- Get all MRs in a match
   SELECT * FROM match_players 
   WHERE match_id = ? AND role = 'MR' AND player_type = 'ROOM_PLAYER_A';
   ```

3. **Data Integrity**: Explicit role prevents confusion
4. **Consistency**: Matches pattern in `user_match_records` table
5. **Future-Proof**: If Admin can be players later, already supported

### Updated Schema:

```sql
CREATE TABLE `match_players` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `match_id` char(36) NOT NULL,
  `player_id` varchar(100) NOT NULL,
  `role` enum('ADMIN','TLM','SLM','FLM','MR') NOT NULL,
  `player_type` enum('ROOM_PLAYER','ROOM_PLAYER_A','ROOM_PLAYER_B','MEMBER_ACCEPTED') NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_match_player_type` (`match_id`, `player_id`, `player_type`),
  KEY `idx_match_id` (`match_id`),
  KEY `idx_player_id` (`player_id`),
  KEY `idx_role` (`role`),  -- ✅ NEW INDEX
  CONSTRAINT `fk_match_players_match` FOREIGN KEY (`match_id`) REFERENCES `matches` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

### Same for `room_players`?

**YES**, add `role` to `room_players` too for the same reasons!

```sql
CREATE TABLE `room_players` (
  `id` char(36) NOT NULL DEFAULT (uuid()),
  `room_id` char(36) NOT NULL,
  `player_id` varchar(100) NOT NULL,
  `role` enum('ADMIN','TLM','SLM','FLM','MR') NOT NULL,  -- ✅ ADD THIS
  `player_type` enum('ALLOWED_MEMBER','PLAYER','MEMBER_ACCEPTED') NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_room_player_type` (`room_id`, `player_id`, `player_type`),
  KEY `idx_room_id` (`room_id`),
  KEY `idx_player_id` (`player_id`),
  KEY `idx_role` (`role`),  -- ✅ NEW INDEX
  CONSTRAINT `fk_room_players_room` FOREIGN KEY (`room_id`) REFERENCES `rooms` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

## Usage Examples

### Get all MR players in a match:
```sql
SELECT mp.*, m.name, m.mr_emp_id 
FROM match_players mp
INNER JOIN mrs m ON mp.player_id = m.id
WHERE mp.match_id = ? AND mp.role = 'MR';
```

### Get all managers who accepted:
```sql
SELECT mp.* 
FROM match_players mp
WHERE mp.match_id = ? 
  AND mp.player_type = 'MEMBER_ACCEPTED'
  AND mp.role IN ('TLM', 'SLM', 'FLM');
```

### Count players by role:
```sql
SELECT role, COUNT(*) as count
FROM match_players
WHERE match_id = ?
GROUP BY role;
```

## Conclusion

**✅ YES, add `role` field to both `match_players` and `room_players` tables**

This will:
- Improve query performance
- Simplify code
- Make data more explicit
- Match the pattern used in `user_match_records`
