# mr_last_match_records Table Analysis

## Current Table Structure

```sql
mr_last_match_records:
- mr_id (FK to mrs)
- match_id (varchar - match ID reference)
- sequence_order (int - order of matches)
- created_at
```

## Purpose in MongoDB

From MongoDB code analysis:
- `lastMatchRecord` is an **array of match IDs** (strings)
- Used to track **which matches an MR participated in**
- Used in `getLastMatchResult` to fetch match details for those IDs
- Used to get the **last 5 matches** quickly
- Maintains **chronological order** of match participation

## Can We Derive This From Other Tables?

### Option 1: From `match_players` table
```sql
-- Get matches where MR participated
SELECT DISTINCT match_id 
FROM match_players 
WHERE player_id = ? 
  AND player_type IN ('ROOM_PLAYER', 'ROOM_PLAYER_A', 'ROOM_PLAYER_B', 'MEMBER_ACCEPTED')
ORDER BY created_at DESC
LIMIT 5;
```

**Pros:**
- ✅ No redundant table needed
- ✅ Single source of truth
- ✅ Automatically includes all matches MR participated in

**Cons:**
- ❌ Need to join/match with MR's actual ID
- ❌ `match_players.player_id` is varchar(100), not FK to mrs.id
- ❌ Need to ensure player_id matches mr_emp_id or mr.id

### Option 2: From `mr_score_each_match` table
```sql
-- Get matches from score records
SELECT DISTINCT match_start_date, match_date
FROM mr_score_each_match
WHERE mr_id = ?
ORDER BY match_start_date DESC
LIMIT 5;
```

**Pros:**
- ✅ Direct FK relationship
- ✅ Already has match date information

**Cons:**
- ❌ Only includes matches where MR has scores
- ❌ Doesn't include matches where MR participated but didn't score
- ❌ No direct match_id reference

### Option 3: Keep `mr_last_match_records` (Current)

**Pros:**
- ✅ Explicit match participation tracking
- ✅ Fast queries (indexed)
- ✅ Maintains sequence order
- ✅ Can track matches even if no score recorded
- ✅ Matches MongoDB structure exactly

**Cons:**
- ❌ Redundant data (could be derived)
- ❌ Need to maintain sync with match_players

## Recommendation: **KEEP `mr_last_match_records`**

### Why?

1. **Performance**: Fast lookup of last N matches without complex joins
2. **Completeness**: Tracks all match participation, not just scored matches
3. **Sequence Order**: Maintains chronological order explicitly
4. **MongoDB Parity**: Matches MongoDB `lastMatchRecord` array structure
5. **Query Simplicity**: Simple query to get last matches:
   ```sql
   SELECT match_id FROM mr_last_match_records 
   WHERE mr_id = ? 
   ORDER BY sequence_order DESC 
   LIMIT 5;
   ```

### Alternative: Use `match_players` with proper linking

If you want to eliminate redundancy, you could:
1. Ensure `match_players.player_id` stores `mr.id` (UUID) instead of `mr_emp_id`
2. Add FK relationship: `match_players.player_id` → `mrs.id`
3. Query directly from `match_players`

But this requires:
- Migration of existing data
- Ensuring all match creation code uses UUIDs
- More complex queries

## Final Recommendation

**✅ KEEP `mr_last_match_records`** because:
- It's optimized for the specific use case (last N matches)
- It's simpler to query
- It matches MongoDB structure
- The redundancy is acceptable for performance benefits
- It tracks participation even without scores

## Usage Pattern

```sql
-- Get last 5 match IDs for an MR
SELECT match_id 
FROM mr_last_match_records 
WHERE mr_id = ? 
ORDER BY sequence_order DESC 
LIMIT 5;

-- Then fetch match details
SELECT * FROM matches 
WHERE id IN (/* match IDs from above */);
```

This is much faster than joining `match_players` and filtering.
