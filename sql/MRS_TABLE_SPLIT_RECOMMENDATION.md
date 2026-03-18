# Should we split `mrs` into 2 tables?

## Current `mrs` table – two concerns

| Category | Columns | Update pattern |
|----------|---------|----------------|
| **Profile / master** | id, mr_emp_id, name, password, email, hq, region, zone, business_unit, team_name, doj, profile_image, flm_id, created_at, updated_at | Rare (admin, profile edit, login) |
| **Game stats (aggregates)** | total_matches, total_score, total_fours, total_sixes, best_score, tournament_best_score, odi_best_score | **Every prescription upload** |
| **Session state** | is_match_on, current_match_id (team_name sometimes overwritten for current match) | When match starts/ends |

---

## Recommendation: **Split is better for scalability**

### Why split?

1. **Write contention** – Every upload does `UPDATE mrs` for the stats columns. Keeping stats in a separate table means:
   - Profile reads (hierarchy, login, admin) don’t lock or get mixed with stats writes.
   - Stats updates only touch `mr_stats`, not the main MR row.

2. **Clear separation** – Master data (who the MR is, org, FLM) vs derived aggregates (totals, best scores). Easier to reason about and to change one without the other.

3. **Future flexibility** – You can index/partition or even move stats to a different store later without touching profile data.

### Cost of splitting

- One extra table and one 1:1 JOIN (or two queries) when you need “MR + stats” (e.g. dashboard, socket after upload).
- Migration and code changes wherever you read/update stats.

---

## Recommended design: keep `mrs` + add `mr_stats`

- **Keep in `mrs`:** All profile + session fields (including `is_match_on`, `current_match_id`, `team_name`). No game aggregates here.
- **New `mr_stats`:** One row per MR; only aggregate stats. Updated on every upload; read when you need totals/bests.

Session fields stay on `mrs` so match-creation and “current match” logic keep using a single table and don’t need to touch `mr_stats`.

---

## When to keep a single table

- Low upload volume and few concurrent profile updates.
- You want minimal schema/code change and no JOINs for “MR + stats”.

For higher traffic and clearer separation, splitting is the more **optimized and maintainable** approach.
