# Role Field Added to match_players and room_players Tables

## Changes Made

### 1. Updated Table Schemas

#### `match_players.sql`
- ✅ Added `role` enum('ADMIN','TLM','SLM','FLM','MR') NOT NULL
- ✅ Added index on `role` for fast queries

#### `room_players.sql`
- ✅ Added `role` enum('ADMIN','TLM','SLM','FLM','MR') NOT NULL
- ✅ Added index on `role` for fast queries

### 2. Updated Code

All INSERT statements in `AdminController.js` now include the `role` field:

- `joinTournaMent()` - Sets role='MR' for players
- `handleScheduleMatchesAdmin()` - Sets role='MR' for players, role from creatorRole for managers
- `sendChallengeByManager()` - Sets role='MR' for players, role from creatorRole for managers

## Benefits

1. **Performance**: Fast queries without checking all user tables
2. **Clarity**: Explicit role for each player
3. **Query Simplicity**: Easy filtering by role
4. **Consistency**: Matches `user_match_records` pattern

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

## Migration Note

If you have existing data, you'll need to populate the `role` field:

```sql
-- For match_players (assuming all current players are MRs)
UPDATE match_players SET role = 'MR' WHERE role IS NULL;

-- For room_players (assuming all current players are MRs)
UPDATE room_players SET role = 'MR' WHERE role IS NULL;
```
