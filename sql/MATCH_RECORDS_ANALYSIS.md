# Match Records Tables Analysis

## Current Tables

### 1. `user_match_records` (Generic)
- Fields: `user_id`, `role` (enum: ADMIN, TLM, SLM, FLM, MR)
- Fields: score, total_fours, total_sixes, match_date, match_start_date, match_end_date, opponent_name, is_tournament, is_admin_upload
- ✅ Can handle all user types

### 2. `tlm_match_records` (Specific)
- Fields: `tlm_id`, score, start_date, is_tournament
- ❌ Redundant - simpler than `user_match_records`

### 3. `slm_match_records` (Specific)
- Fields: `slm_id`, score, start_date, is_tournament
- ❌ Redundant - simpler than `user_match_records`

### 4. `flm_match_records` (Specific)
- Fields: `flm_id`, score, start_date, is_tournament
- ❌ Redundant - simpler than `user_match_records`

### 5. `mr_score_each_match` (MR-Specific)
- Fields: `mr_id`, score, total_fours, total_sixes, match_date, match_start_date, match_end_date, opponent_name, time_of_upload, is_tournament, is_admin_upload, **brand scores**, **target values**, **sales values**, **percentage factors**, **pcpm values**
- ✅ **KEEP** - Has many MR-specific fields not in `user_match_records`

### 6. `admin_match_records` (Admin-Specific)
- Fields: `admin_id`, score, start_date
- ❌ Redundant - can use `user_match_records` with role='ADMIN'

## MongoDB Structure

From MongoDB models:
- **TLM/SLM/FLM**: Simple `EachMatchRecord` with just: `score`, `startDate`, `isTournament`
- **MR**: Complex `MrScoreEachMatch` with many fields (brands, targets, sales, etc.)
- **Admin**: Simple `EachMatchRecord` with: `score`, `startDate`

## Recommendation

### ✅ USE `user_match_records` for:
- **TLM** match records
- **SLM** match records  
- **FLM** match records
- **Admin** match records

### ✅ KEEP `mr_score_each_match` for:
- **MR** match records (has many MR-specific fields)

### ❌ REMOVE (Redundant):
- `tlm_match_records`
- `slm_match_records`
- `flm_match_records`
- `admin_match_records`

## Benefits

1. **Simpler Schema**: One table instead of 5 separate tables
2. **Easier Queries**: Can query all user types together
3. **Consistent Structure**: Same fields for TLM/SLM/FLM/Admin
4. **MR Kept Separate**: MR needs special fields (brands, targets, sales)

## Migration

When removing specific tables, migrate data to `user_match_records`:

```sql
-- Migrate TLM records
INSERT INTO user_match_records (user_id, role, score, match_start_date, is_tournament, created_at)
SELECT tlm_id, 'TLM', score, start_date, is_tournament, created_at
FROM tlm_match_records;

-- Migrate SLM records
INSERT INTO user_match_records (user_id, role, score, match_start_date, is_tournament, created_at)
SELECT slm_id, 'SLM', score, start_date, is_tournament, created_at
FROM slm_match_records;

-- Migrate FLM records
INSERT INTO user_match_records (user_id, role, score, match_start_date, is_tournament, created_at)
SELECT flm_id, 'FLM', score, start_date, is_tournament, created_at
FROM flm_match_records;

-- Migrate Admin records
INSERT INTO user_match_records (user_id, role, score, match_start_date, created_at)
SELECT admin_id, 'ADMIN', score, start_date, created_at
FROM admin_match_records;
```

## Query Examples

### Get all match records for a TLM:
```sql
SELECT * FROM user_match_records 
WHERE user_id = ? AND role = 'TLM'
ORDER BY match_start_date DESC;
```

### Get all match records for any user:
```sql
SELECT * FROM user_match_records 
WHERE user_id = ? AND role = ?
ORDER BY match_start_date DESC;
```

### Get match records across all roles:
```sql
SELECT role, COUNT(*) as match_count, SUM(CAST(score AS UNSIGNED)) as total_score
FROM user_match_records
WHERE match_start_date BETWEEN ? AND ?
GROUP BY role;
```
