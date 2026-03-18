# Database Schema Documentation

## Overview
This document describes the SQL database schema converted from MongoDB. All nested arrays have been normalized into separate tables to optimize queries and maintain data integrity.

## Table Relationships

### User Hierarchy
```
admins (1) ──< (many) tlms
tlms (1) ──< (many) slms  
slms (1) ──< (many) flms
flms (1) ──< (many) mrs
```

### Core Tables

#### Users
- **admins** - Admin users with roles (SUPER_ADMIN, CONTENT_ADMIN, REPORT_ADMIN)
- **tlms** - Territory Level Managers
- **slms** - State Level Managers  
- **flms** - Field Level Managers
- **mrs** - Medical Representatives

#### Matches & Rooms
- **matches** - Match details (teamA, teamB, dates, tournament flag)
- **match_results** - Results for each match (scores, winner)
- **match_players** - Players assigned to matches (roomPlayers, roomPlayersA, roomPlayersB, membersAccepted)
- **rooms** - Challenge rooms created by managers
- **room_players** - Players in rooms (allowedMembers, players, membersAccepted)
- **room_managers** - Managers who accepted/rejected rooms

#### User Data
- **mr_uploads** - Prescription uploads by MRs
- **mr_score_each_match** - Detailed match scores for MRs
- **mr_last_match_records** - Last match IDs for MRs
- **mr_login_logs** - Login history for MRs
- **flm_match_records** - Match records for FLMs
- **flm_login_logs** - Login history for FLMs
- **slm_match_records** - Match records for SLMs
- **slm_login_logs** - Login history for SLMs
- **tlm_match_records** - Match records for TLMs
- **tlm_login_logs** - Login history for TLMs
- **admin_match_records** - Match records for Admins
- **admin_matches** - Live/Upcoming/Past matches for Admins
- **user_match_records** - Generic match records table (can be used for any user type)

#### Support & Communication
- **support** - Support tickets/cases
- **support_queries** - Queries in support tickets (normalized from Query array)
- **support_replies** - Replies in support tickets (normalized from Reply array)
- **notifications** - System notifications
- **popups** - Popup messages/images

#### Companies & Brands
- **companies** - Company information
- **company_restrictions** - User restrictions per company
- **company_wise_monthly** - Monthly report flags per company
- **company_months_provide** - Months provided per company
- **company_months_provide_months** - Individual months (normalized from Months array)
- **brands** - Brand names and points

#### Live Users
- **live_users** - Live user count tracking
- **live_user_details** - Details of live users (normalized from PlayerDetails array)

#### Match Management
- **match_schedules** - Match duration settings
- **weekly_match_results** - Weekly match result summaries
- **weekly_match_result_matches** - Matches in weekly results (normalized from matches array)

#### Other
- **user_trackage** - User tracking summary (JSON field)
- **admin_tlm_relations** - Many-to-many relationship between admins and TLMs

## Key Normalizations

### From MongoDB Nested Arrays to SQL Tables

1. **MR Model:**
   - `MRUploadedData[]` → `mr_uploads` table
   - `MrScoreEachMatch[]` → `mr_score_each_match` table
   - `lastMatchRecord[]` → `mr_last_match_records` table
   - `loginLogs[]` → `mr_login_logs` table

2. **Admin Model:**
   - `EachMatchRecord[]` → `admin_match_records` table
   - `LiveMatches[]` → `admin_matches` table (match_type='LIVE')
   - `UpcomingMatches[]` → `admin_matches` table (match_type='UPCOMING')
   - `PastMatches[]` → `admin_matches` table (match_type='PAST')
   - `Tlm[]` → `admin_tlm_relations` table

3. **Matches Schema:**
   - `roomPlayers[]` → `match_players` table (player_type='ROOM_PLAYER')
   - `roomPlayersA[]` → `match_players` table (player_type='ROOM_PLAYER_A')
   - `roomPlayersB[]` → `match_players` table (player_type='ROOM_PLAYER_B')
   - `membersAccepted[]` → `match_players` table (player_type='MEMBER_ACCEPTED')
   - `MatchResult[]` → `match_results` table

4. **Room Model:**
   - `allowedMembers[]` → `room_players` table (player_type='ALLOWED_MEMBER')
   - `players[]` → `room_players` table (player_type='PLAYER')
   - `membersAccepted[]` → `room_players` table (player_type='MEMBER_ACCEPTED')
   - `AcceptedManager[]` → `room_managers` table (manager_type='ACCEPTED')
   - `RejectedManager[]` → `room_managers` table (manager_type='REJECTED')

5. **Support Model:**
   - `Query[]` → `support_queries` table
   - `Reply[]` → `support_replies` table

6. **LiveUser Model:**
   - `PlayerDetails[]` → `live_user_details` table

7. **Company Models:**
   - `Months[]` → `company_months_provide_months` table
   - `UserRestrict[]` → `company_restrictions` table (with JSON field for complex data)

8. **WeeklyMatchResults:**
   - `matches[]` → `weekly_match_result_matches` table

## API Response Mapping

When building API responses, you'll need to:
1. Join related tables to reconstruct nested arrays
2. Convert numeric fields to strings if MongoDB stored them as strings
3. Format dates as "DD-MM-YYYY" strings to match MongoDB format
4. Aggregate arrays from normalized tables

### Example: Getting MR Profile with Nested Data

```sql
-- Get MR with uploads
SELECT m.*, 
       JSON_ARRAYAGG(
         JSON_OBJECT(
           'DrName', mu.doctor_name,
           'Points', mu.points,
           'Status', mu.status,
           ...
         )
       ) as MRUploadedData
FROM mrs m
LEFT JOIN mr_uploads mu ON m.id = mu.mr_id
WHERE m.id = ?
GROUP BY m.id;

-- Get MR with match scores
SELECT m.*,
       JSON_ARRAYAGG(
         JSON_OBJECT(
           'Score', ms.score,
           'MatchDate', ms.match_date,
           ...
         )
       ) as MrScoreEachMatch
FROM mrs m
LEFT JOIN mr_score_each_match ms ON m.id = ms.mr_id
WHERE m.id = ?
GROUP BY m.id;
```

## Indexes

All tables have appropriate indexes on:
- Foreign keys
- Frequently queried fields (dates, status, user IDs)
- Unique constraints where applicable

## Notes

- All IDs use UUID (char(36)) format
- Dates stored as VARCHAR(50) to match MongoDB "DD-MM-YYYY" format
- Numeric scores stored as VARCHAR(50) to match MongoDB string storage
- JSON fields used where MongoDB had complex nested objects
- All foreign keys have ON DELETE CASCADE or ON DELETE SET NULL as appropriate
