const { getPool } = require("../config/db");
const { v4: uuidv4 } = require("uuid");
const jwt = require("jsonwebtoken");
const { getIo: _getIo } = require("../WebSocket");

// Safe wrapper — returns null instead of throwing when socket is not yet initialized
const getIo = () => {
  try {
    return _getIo();
  } catch (err) {
    console.error("❌ getIo failed:", err.message);
    return null;
  }
};
const admin = require("firebase-admin");
const {
  parseMatchStartDate,
  normalizeDateForCompare,
  isTodayInRange,
  isDateOnOrBeforeToday,
  toMySQLDate,
} = require("../utils/dateUtils");
const path = require("path");
const fs = require("fs");

// Helper arrays for notifications
const fourRunsArray = [
  "Lovely timing! That's four runs! 🎊",
  "Beautiful shot racing away for four! ✨",
  "Timed to perfection—four runs! 🎉",
  "Sweet connection and that's four! 🎆",
  "Elegant stroke finds four runs! 🎉",
  "Placed perfectly—four runs! 🎊",
  "A classy shot earns four runs! ✨",
  "That's pure timing—four! 🎉",
  "Crisp hit and four more! 🎆",
  "He guides it neatly for four! 🎉",
];

const sixRunsArray = [
  "It's gone all the way! A massive six! 🎉",
  "What a shot! That flies for six! ✨",
  "Boom! A massive six into the crowd! 🎊",
  "That's been launched—clean six! 🎆",
  "Pure power! That's a towering six! 🎇",
  "Straight off the bat for six! 🎉",
  "He's smashed it high—six runs! 🎊",
  "What timing! That's a glorious six! ✨",
  "Out of the park! Maximum six! 🎆",
  "That ball is gone—big six! 🎇",
];

const getRandomString = (array) =>
  array[Math.floor(Math.random() * array.length)];

function toDDMMYYYYFromDateLike(val) {
  if (!val) return "";
  if (typeof val === "string" && /^\d{2}-\d{2}-\d{4}$/.test(val)) return val;
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return "";
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = String(d.getFullYear());
  return `${day}-${month}-${year}`;
}

function mapUploadRowForResponse(r) {
  return {
    _id: r.id,
    DrName: r.doctor_name || "",
    Specility: r.speciality || "-",
    MOBNO: r.mobile_number || "",
    ScCode: r.sc_code || "",
    BrandName: r.brand_name || "",
    Points: r.points != null ? String(r.points) : "0",
    NoRxns: r.no_rxns != null ? String(r.no_rxns) : "",
    RxnDuration: r.rxn_duration != null ? String(r.rxn_duration) : "",
    PrescriptionImage: r.prescription_image || "",
    DateOfUpload: toDDMMYYYYFromDateLike(r.date_of_upload),
    TimeOfUpload: r.time_of_upload || "",
    isTournament: r.is_tournament === 1,
    Status: r.status,
    Reason: r.reason ?? null,
    Attempt: r.attempt != null ? r.attempt : 0,
    DateOfCreation: toDDMMYYYYFromDateLike(r.created_at),
  };
}

/**
 * Resolve a user (MR/FLM/SLM/TLM) by id from SQL, returning its row and a role label.
 */
async function findUserById(connection, id) {
  const [mrRows] = await connection.execute(
    `SELECT id, profile_image FROM mrs WHERE id = ? LIMIT 1`,
    [id]
  );
  if (mrRows.length > 0) return { row: mrRows[0], role: "MR", table: "mrs" };

  const [flmRows] = await connection.execute(
    `SELECT id, profile_image FROM flms WHERE id = ? LIMIT 1`,
    [id]
  );
  if (flmRows.length > 0)
    return { row: flmRows[0], role: "FLM", table: "flms" };

  const [slmRows] = await connection.execute(
    `SELECT id, profile_image FROM slms WHERE id = ? LIMIT 1`,
    [id]
  );
  if (slmRows.length > 0)
    return { row: slmRows[0], role: "SLM", table: "slms" };

  const [tlmRows] = await connection.execute(
    `SELECT id, profile_image FROM tlms WHERE id = ? LIMIT 1`,
    [id]
  );
  if (tlmRows.length > 0)
    return { row: tlmRows[0], role: "TLM", table: "tlms" };

  return null;
}

// /**
//  * Get FCM device tokens for a company (business_unit).
//  * SQL-backed: reads tokens from mr_device_tokens (no Firestore dependency).
//  * Deduplicates tokens so each physical device only receives one notification.
//  */
// async function getTokensFromSql(companyName) {
//   let connection;
//   try {
//     const pool = getPool();
//     connection = await pool.getConnection();
//     const [rows] = await connection.execute(
//       `SELECT m.mr_emp_id, t.token, t.created_at
//        FROM mrs m
//        INNER JOIN mr_device_tokens t ON t.mr_id = m.id
//        WHERE m.business_unit = ?
//        ORDER BY m.mr_emp_id`,
//       [companyName],
//     );
//     const byUser = new Map();
//     const seenTokens = new Set();
//     for (const r of rows || []) {
//       const userId = r.mr_emp_id ? String(r.mr_emp_id) : null;
//       const token = r.token ? String(r.token).trim() : null;
//       if (!userId || !token) continue;
//       if (seenTokens.has(token)) continue;
//       seenTokens.add(token);
//       if (!byUser.has(userId)) {
//         byUser.set(userId, { id: userId, tokens: [], role: "MR", CompanyName: companyName });
//       }
//       byUser.get(userId).tokens.push(token);
//     }
//     return Array.from(byUser.values());
//   } catch (error) {
//     console.error("❌ getTokensFromSql error:", error.message);
//     return [];
//   } finally {
//     if (connection) connection.release();
//   }
// }

/**
 * Get FCM device tokens from Firestore — identical to the Mongo version.
 * The mobile app writes deviceTokens to Firestore (users collection).
 * Business unit lookup uses SQL (mrs table) instead of Mongoose.
 */
async function getTokensFromFirestore(companyName) {
  try {
    const tokens = new Set();
    const usersCollection = admin.firestore().collection("users");
    const usersSnapshot = await usersCollection.get();
    const usersWithTokens = [];

    let connection;
    try {
      connection = await getPool().getConnection();

      for (const userDoc of usersSnapshot.docs) {
        const userData = userDoc.data();
        if (
          userData &&
          userData.deviceTokens &&
          Array.isArray(userData.deviceTokens)
        ) {
          const userId = userDoc.id;

          const [mrRows] = await connection.execute(
            `SELECT business_unit FROM mrs WHERE mr_emp_id = ? LIMIT 1`,
            [userId],
          );

          let role = null;
          let BUSINESSUNIT = null;

          if (mrRows.length > 0) {
            role = "Mr";
            BUSINESSUNIT = mrRows[0].business_unit;
          }

          if (BUSINESSUNIT === companyName) {
            usersWithTokens.push({
              id: userId,
              tokens: userData.deviceTokens,
              role,
              CompanyName: BUSINESSUNIT,
            });

            userData.deviceTokens.forEach((token) => tokens.add(token));
          }
        }
      }
    } finally {
      if (connection) connection.release();
    }

    console.log(`[FCM] getTokensFromFirestore: ${usersWithTokens.length} users, ${tokens.size} unique tokens for "${companyName}"`);
    return Array.from(usersWithTokens);
  } catch (error) {
    console.error("Error getting tokens from Firestore:", error);
    return [];
  }
}

/**
 * Send FCM push notification — identical to the Mongo version.
 * Reads tokens from Firestore, sends via sendEachForMulticast.
 */
async function sendMessage(title, body, companyName) {
  try {
    const tokenData = await getTokensFromFirestore(companyName);

    const tokens = tokenData.flatMap((entry) => entry.tokens);

    if (!tokens.length) {
      console.log("No valid tokens found for company:", companyName);
      return;
    }

    const message = {
      tokens,
      notification: {
        title,
        body,
      },
      data: {
        title,
        body,
      },
    };

    const response = await admin.messaging().sendEachForMulticast(message);

    console.log(`${response.successCount} messages were sent successfully`);
    console.log(`${response.failureCount} messages failed to send`);

    if (response.failureCount > 0) {
      console.error("Failed responses:", response.responses);
    }
  } catch (error) {
    console.error("Error sending message:", error);
  }
}

// Compute winner and result text from team scores (avoids second SELECT/UPDATE on match_results)
const getWinnerAndResult = (teamAScore, teamBScore, teamAName, teamBName) => {
  const a = parseInt(teamAScore) || 0;
  const b = parseInt(teamBScore) || 0;
  if (a && !b) return { winner: "Team A win", result: teamAName || "Team A" };
  if (b && !a) return { winner: "Team B win", result: teamBName || "Team B" };
  if (a > b) return { winner: "Team A win", result: teamAName || "Team A" };
  if (a === b) return { winner: "Draw", result: "Draw" };
  return { winner: "Team B win", result: teamBName || "Team B" };
};

/**
 * Handle prescription data upload
 * Optimized SQL version with transactions for data integrity
 */
const handleUploadPrescriptionData = async (req, res) => {
  const pool = getPool();
  let connection;

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const mrId = req.params.id;
    const matchId = req.params.matchId;
    let NotifyPoints = 0;

    // Validate required fields
    const {
      Name,
      Specility,
      MOBNO,
      ScCode,
      BrandName,
      NoRxns,
      RxnDuration,
      DateOfUpload,
    } = req.body;
    const PrescriptionImage = req.file?.filename || "";

    if (
      !Name ||
      !ScCode ||
      !BrandName ||
      BrandName === "-" ||
      !NoRxns ||
      NoRxns === "-" ||
      !PrescriptionImage
    ) {
      const missingFields = [];
      if (!Name) missingFields.push("Name");
      if (!ScCode) missingFields.push("ScCode");
      if (!BrandName) missingFields.push("BrandName");
      if (!NoRxns) missingFields.push("NoRxns");
      if (!PrescriptionImage) missingFields.push("PrescriptionImage");

      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "Missing required fields: " + missingFields.join(", "),
      });
    }

    if (!BrandName || !NoRxns || !RxnDuration || !DateOfUpload) {
      await connection.rollback();
      return res.status(400).json({
        message: "Please fill all required details",
        success: false,
      });
    }

    // Check if MR exists (include flm_id for manager roll-up fallback)
    const [mrRows] = await connection.execute(
      `SELECT id, mr_emp_id, name, team_name, business_unit, flm_id FROM mrs WHERE id = ?`,
      [mrId],
    );

    if (mrRows.length === 0) {
      await connection.rollback();
      return res.status(501).json({
        message: "MR Id Not Found..!!",
        success: false,
      });
    }

    const mrExist = mrRows[0];

    // Check if Match exists (include room_id to avoid extra query)
    const [matchRows] = await connection.execute(
      `SELECT id, creator_id, creator_role, team_a, team_b, start_date, end_date, is_tournament, room_id 
       FROM matches WHERE id = ?`,
      [matchId],
    );

    if (matchRows.length === 0) {
      await connection.rollback();
      return res.status(501).json({
        message: "Match Not Found..!!",
        success: false,
      });
    }

    const matchExist = matchRows[0];

    // Determine match key (tournament uses start_date, ODI uses DateOfUpload)
    // const matchKey = matchExist.is_tournament ? matchExist.start_date : DateOfUpload;
    const rawMatchKey = matchExist.is_tournament
      ? matchExist.start_date
      : DateOfUpload;

    const matchKey = toMySQLDate(rawMatchKey); // convert here

    const matchStartDate = matchExist.start_date;
    const matchEndDate = matchExist.end_date;

    // Format time
    const uploadTime1 = new Date();
    const formattedTime1 = `${uploadTime1.getHours().toString().padStart(2, "0")}:${uploadTime1
      .getMinutes()
      .toString()
      .padStart(2, "0")}`;

    const uploadTime = new Date();
    const formattedTime = `${uploadTime.getHours().toString().padStart(2, "0")}:${uploadTime
      .getMinutes()
      .toString()
      .padStart(2, "0")}`;

    const dateOfCreation = new Date()
      .toLocaleDateString("en-GB")
      .replace(/\//g, "-");

    // Get brand points
    let brandPoints = "0";
    if (BrandName) {
      const [brandRows] = await connection.execute(
        `SELECT points FROM brands WHERE brand_name = ?`,
        [BrandName],
      );

      if (brandRows.length > 0) {
        brandPoints = brandRows[0].points || "0";
        NotifyPoints = parseInt(brandPoints);
      }
    }

    // Calculate score
    const pointValue = parseInt(brandPoints);
    let score = 0;
    let foursCount = 0;
    let sixesCount = 0;

    if (pointValue === 4) {
      console.log("FOURRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRR")
      foursCount = parseInt(NoRxns);
      score = 4 * parseInt(NoRxns);
      NotifyPoints = NotifyPoints * parseInt(NoRxns);
      const title = getRandomString(fourRunsArray);
      const message = `4 Runs - ${mrExist.team_name}`;
      sendMessage(title, message, mrExist.business_unit);
    } else if (pointValue === 6) {
      console.log("Itssssssssssssssssssssssssssssssssssssss a Ssssssssssssssix")

      sixesCount = parseInt(NoRxns);
      score = 6 * parseInt(NoRxns);
      NotifyPoints = NotifyPoints * parseInt(NoRxns);
      const title = getRandomString(sixRunsArray);
      const message = `6 Runs - ${mrExist.team_name}`;
      sendMessage(title, message, mrExist.business_unit);
    } else {
      score = pointValue * parseInt(NoRxns);
      NotifyPoints = NotifyPoints * parseInt(NoRxns);
    }

    // Insert MR upload record (match_id for reject/approve API)
    const uploadId = uuidv4();
    await connection.execute(
      `INSERT INTO mr_uploads 
       (id, mr_id, match_id, doctor_name, speciality, mobile_number, sc_code, brand_name, points, 
        no_rxns, rxn_duration, prescription_image, date_of_upload, 
        time_of_upload, is_tournament, status) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        uploadId,
        mrId,
        matchId,
        Name || "",
        Specility || "",
        MOBNO || "",
        ScCode || "",
        BrandName,
        parseInt(brandPoints) || 0,
        parseInt(NoRxns) || 0,
        RxnDuration || null,
        PrescriptionImage,
        toMySQLDate(DateOfUpload),
        formattedTime1,
        matchExist.is_tournament ? 1 : 0,
        "Pending",
      ],
    );

    // Find or create MR score entry: one row per (mr_id, match_id). Lookup by match_id first; fallback to date for legacy rows.
    let [existingScoreRows] = await connection.execute(
      `SELECT id, score, total_fours, total_sixes FROM mr_score_each_match 
       WHERE mr_id = ? AND match_id = ? LIMIT 1`,
      [mrId, matchId],
    );
    if (existingScoreRows.length === 0) {
      [existingScoreRows] = await connection.execute(
        `SELECT id, score, total_fours, total_sixes FROM mr_score_each_match 
         WHERE mr_id = ? AND (match_start_date = ? OR match_start_date = ?)
         LIMIT 1`,
        [mrId, matchKey, matchStartDate || matchKey],
      );
    }

    if (existingScoreRows.length > 0) {
      const existing = existingScoreRows[0];
      const newScore = (parseInt(existing.score) || 0) + score;
      const newFours = (parseInt(existing.total_fours) || 0) + foursCount;
      const newSixes = (parseInt(existing.total_sixes) || 0) + sixesCount;

      await connection.execute(
        `UPDATE mr_score_each_match 
         SET score = ?, total_fours = ?, total_sixes = ?, time_of_upload = ?, 
             match_start_date = ?, match_date = ?, match_id = ?
         WHERE id = ?`,
        [
          newScore.toString(),
          newFours.toString(),
          newSixes.toString(),
          formattedTime,
          matchKey,
          matchKey,
          matchId,
          existing.id,
        ],
      );
    } else {
      await connection.execute(
        `INSERT INTO mr_score_each_match 
         (id, mr_id, match_id, score, total_fours, total_sixes, match_date, match_start_date, 
          match_end_date, time_of_upload, is_tournament) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          mrId,
          matchId,
          score.toString(),
          foursCount.toString(),
          sixesCount.toString(),
          matchKey,
          matchKey,
          matchEndDate,
          formattedTime,
          matchExist.is_tournament ? 1 : 0,
        ],
      );
    }

    // Determine which team the MR belongs to (Team A or Team B)
    // Prefer ROOM_PLAYER_A/ROOM_PLAYER_B (or team_side); ignore legacy ROOM_PLAYER rows if any
    const [playerRows] = await connection.execute(
      `SELECT player_type, team_side FROM match_players 
       WHERE match_id = ? AND player_id = ? AND role = 'MR' 
         AND player_type IN ('ROOM_PLAYER_A', 'ROOM_PLAYER_B')
       LIMIT 1`,
      [matchId, mrId],
    );

    // Team side: use team_side when present (avoids hierarchy for team A/B), else derive from player_type
    const playerType = playerRows.length > 0 ? playerRows[0].player_type : null;
    const teamSide = playerRows.length > 0 ? playerRows[0].team_side : null;
    const isTeamA = teamSide === "A" || playerType === "ROOM_PLAYER_A";
    const isTeamB = teamSide === "B" || playerType === "ROOM_PLAYER_B";

    console.log("playerRows:", playerRows);
    console.log("playerType:", playerType);
    console.log("teamSide:", teamSide);
    console.log("isTeamA:", isTeamA);
    console.log("isTeamB:", isTeamB);

    // Determine manager hierarchy and update user_match_records
    let managerId = null;
    let managerRole = null;
    let isCreatorTeam = false;
    const roomId = matchExist.room_id || null;

    // if (matchExist.creator_role === "FLM") {
    //   // Check if MR belongs to creator's FLM
    //   const [flmRows] = await connection.execute(
    //     `SELECT id FROM flms WHERE id = ? AND id IN (SELECT flm_id FROM mrs WHERE id = ?)`,
    //     [matchExist.creator_id, mrId]
    //   );
    //   if (flmRows.length > 0) {
    //     managerId = matchExist.creator_id;
    //     managerRole = "FLM";
    //     isCreatorTeam = true;
    //   } else if (roomId) {
    //     // Check alternate manager (first member accepted)
    //     const [altRows] = await connection.execute(
    //       `SELECT manager_id FROM room_managers
    //        WHERE room_id = ? AND manager_type = 'ACCEPTED'
    //        AND manager_id != ?
    //        LIMIT 1`,
    //       [roomId, matchExist.creator_id]
    //     );
    //     if (altRows.length > 0) {
    //       const [altFlmRows] = await connection.execute(
    //         `SELECT id FROM flms WHERE id = ? AND id IN (SELECT flm_id FROM mrs WHERE id = ?)`,
    //         [altRows[0].manager_id, mrId]
    //       );
    //       if (altFlmRows.length > 0) {
    //         managerId = altRows[0].manager_id;
    //         managerRole = "FLM";
    //         isCreatorTeam = false;
    //       }
    //     }
    //   }
    // } else if (matchExist.creator_role === "SLM") {
    //   // Check if MR belongs to creator's SLM hierarchy
    //   const [slmRows] = await connection.execute(
    //     `SELECT sl.id FROM slms sl
    //      JOIN flms fl ON fl.slm_id = sl.id
    //      JOIN mrs mr ON mr.flm_id = fl.id
    //      WHERE sl.id = ? AND mr.id = ?`,
    //     [matchExist.creator_id, mrId]
    //   );
    //   if (slmRows.length > 0) {
    //     managerId = matchExist.creator_id;
    //     managerRole = "SLM";
    //     isCreatorTeam = true;
    //   } else if (roomId) {
    //     // Check alternate manager
    //     const [altRows] = await connection.execute(
    //       `SELECT manager_id FROM room_managers
    //        WHERE room_id = ? AND manager_type = 'ACCEPTED'
    //        AND manager_id != ?
    //        LIMIT 1`,
    //       [roomId, matchExist.creator_id]
    //     );
    //     if (altRows.length > 0) {
    //       const [altSlmRows] = await connection.execute(
    //         `SELECT sl.id FROM slms sl
    //          JOIN flms fl ON fl.slm_id = sl.id
    //          JOIN mrs mr ON mr.flm_id = fl.id
    //          WHERE sl.id = ? AND mr.id = ?`,
    //         [altRows[0].manager_id, mrId]
    //       );
    //       if (altSlmRows.length > 0) {
    //         managerId = altRows[0].manager_id;
    //         managerRole = "SLM";
    //         isCreatorTeam = false;
    //       }
    //     }
    //   }
    // } else if (matchExist.creator_role === "TLM") {
    //   // Check if MR belongs to creator's TLM hierarchy
    //   const [tlmRows] = await connection.execute(
    //     `SELECT tl.id FROM tlms tl
    //      JOIN slms sl ON sl.tlm_id = tl.id
    //      JOIN flms fl ON fl.slm_id = sl.id
    //      JOIN mrs mr ON mr.flm_id = fl.id
    //      WHERE tl.id = ? AND mr.id = ?`,
    //     [matchExist.creator_id, mrId]
    //   );
    //   if (tlmRows.length > 0) {
    //     managerId = matchExist.creator_id;
    //     managerRole = "TLM";
    //     isCreatorTeam = true;
    //   } else if (roomId) {
    //     // Check alternate manager
    //     const [altRows] = await connection.execute(
    //       `SELECT manager_id FROM room_managers
    //        WHERE room_id = ? AND manager_type = 'ACCEPTED'
    //        AND manager_id != ?
    //        LIMIT 1`,
    //       [roomId, matchExist.creator_id]
    //     );
    //     if (altRows.length > 0) {
    //       const [altTlmRows] = await connection.execute(
    //         `SELECT tl.id FROM tlms tl
    //          JOIN slms sl ON sl.tlm_id = tl.id
    //          JOIN flms fl ON fl.slm_id = sl.id
    //          JOIN mrs mr ON mr.flm_id = fl.id
    //          WHERE tl.id = ? AND mr.id = ?`,
    //         [altRows[0].manager_id, mrId]
    //       );
    //       if (altTlmRows.length > 0) {
    //         managerId = altRows[0].manager_id;
    //         managerRole = "TLM";
    //         isCreatorTeam = false;
    //       }
    //     }
    //   }
    // }

    if (isTeamA) {
      managerId = matchExist.creator_id;
      managerRole = matchExist.creator_role;
    } else if (isTeamB && matchExist.room_id) {
      // room_managers.room_id = rooms.id (PK); matches.room_id = rooms.room_id (logical id). Resolve via JOIN.
      const [altRows] = await connection.execute(
        `SELECT rm.manager_id, rm.role 
     FROM room_managers rm
     INNER JOIN rooms r ON r.id = rm.room_id
     WHERE r.room_id = ? AND rm.manager_type = 'ACCEPTED' AND rm.manager_id != ?
     LIMIT 1`,
        [matchExist.room_id, matchExist.creator_id],
      );

      if (altRows.length > 0) {
        managerId = altRows[0].manager_id;
        const fromTable =
          altRows[0].role && ["TLM", "SLM", "FLM"].includes(altRows[0].role)
            ? altRows[0].role
            : null;
        if (fromTable) {
          managerRole = fromTable;
        } else {
          const [tlmRows] = await connection.execute(
            `SELECT id FROM tlms WHERE id = ? LIMIT 1`,
            [managerId],
          );
          const [slmRows] = await connection.execute(
            `SELECT id FROM slms WHERE id = ? LIMIT 1`,
            [managerId],
          );
          const [flmRows] = await connection.execute(
            `SELECT id FROM flms WHERE id = ? LIMIT 1`,
            [managerId],
          );
          if (tlmRows.length > 0) managerRole = "TLM";
          else if (slmRows.length > 0) managerRole = "SLM";
          else if (flmRows.length > 0) managerRole = "FLM";
        }
      }
    }

    // Fallback: if no manager from team (e.g. room_managers missing joining row), roll up to MR's FLM
    if (!managerId && mrExist.flm_id) {
      managerId = mrExist.flm_id;
      managerRole = "FLM";
    }

    console.log("managerId:", managerId);
    console.log("managerRole:", managerRole);

    // Update user_match_records for manager (by match_id only)
    if (managerId && managerRole && matchId) {
      const [existingManagerRecord] = await connection.execute(
        `SELECT id, score, total_fours, total_sixes FROM user_match_records 
         WHERE user_id = ? AND role = ? AND match_id = ? LIMIT 1`,
        [managerId, managerRole, matchId],
      );

      if (existingManagerRecord.length > 0) {
        const rec = existingManagerRecord[0];
        const newScore = (parseInt(rec.score) || 0) + score;
        const newFours = (parseInt(rec.total_fours) || 0) + foursCount;
        const newSixes = (parseInt(rec.total_sixes) || 0) + sixesCount;
        await connection.execute(
          `UPDATE user_match_records SET score = ?, total_fours = ?, total_sixes = ? WHERE id = ?`,
          [newScore.toString(), newFours.toString(), newSixes.toString(), rec.id],
        );
      } else {
        await connection.execute(
          `INSERT INTO user_match_records 
           (id, user_id, role, match_id, score, total_fours, total_sixes, match_start_date, is_tournament) 
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            uuidv4(),
            managerId,
            managerRole,
            matchId,
            score.toString(),
            foursCount.toString(),
            sixesCount.toString(),
            matchKey,
            matchExist.is_tournament ? 1 : 0,
          ],
        );
      }
    }

    // Update match_results (Team A or Team B score)
    const [existingMatchResult] = await connection.execute(
      `SELECT id, team_a_score, team_b_score FROM match_results 
       WHERE match_id = ? AND start_date = ?`,
      [matchId, matchKey],
    );

    if (existingMatchResult.length > 0) {
      const result = existingMatchResult[0];
      let newTeamAScore = parseInt(result.team_a_score) || 0;
      let newTeamBScore = parseInt(result.team_b_score) || 0;

      // Determine which team to update based on team_side/player_type or manager hierarchy
      // if (isTeamA || (isCreatorTeam && !isTeamB)) {\
      if (isTeamA) {
        newTeamAScore += score;
      }
      // else if (isTeamB || (!isCreatorTeam && !isTeamA)) {
      else if (isTeamB) {
        newTeamBScore += score;
      } else {
        if (isCreatorTeam) {
          newTeamAScore += score;
        } else {
          newTeamBScore += score;
        }
      }

      const { winner, result: resultText } = getWinnerAndResult(
        newTeamAScore,
        newTeamBScore,
        matchExist.team_a,
        matchExist.team_b,
      );
      await connection.execute(
        `UPDATE match_results 
         SET team_a_score = ?, team_b_score = ?, winner = ?, result = ? 
         WHERE id = ?`,
        [
          newTeamAScore.toString(),
          newTeamBScore.toString(),
          winner,
          resultText,
          result.id,
        ],
      );
    } else {
      let teamAScore = "0";
      let teamBScore = "0";

      // if (isTeamA || (isCreatorTeam && !isTeamB)) {\
      if (isTeamA) {
        teamAScore = score.toString();
      }
      // else if (isTeamB || (!isCreatorTeam && !isTeamA)) {
      else if (isTeamB) {
        teamBScore = score.toString();
      } else {
        if (isCreatorTeam) {
          teamAScore = score.toString();
        } else {
          teamBScore = score.toString();
        }
      }

      const { winner, result: resultText } = getWinnerAndResult(
        teamAScore,
        teamBScore,
        matchExist.team_a,
        matchExist.team_b,
      );
      await connection.execute(
        `INSERT INTO match_results 
         (id, match_id, start_date, team_a_score, team_b_score, winner, result, is_tournament) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          uuidv4(),
          matchId,
          matchKey,
          teamAScore,
          teamBScore,
          winner,
          resultText,
          matchExist.is_tournament ? 1 : 0,
        ],
      );
    }

    // Update MR totals: one row per distinct match (normalize match_start_date so DD-MM-YYYY and YYYY-MM-DD count as same match), then aggregate
    const [mrTotals] = await connection.execute(
      `SELECT 
         COUNT(*) as total_matches,
         COALESCE(SUM(score_sum), 0) as total_score,
         COALESCE(SUM(fours_sum), 0) as total_fours,
         COALESCE(SUM(sixes_sum), 0) as total_sixes,
         COALESCE(MAX(score_sum), 0) as best_score,
         COALESCE(MAX(CASE WHEN is_tournament = 1 THEN score_sum ELSE 0 END), 0) as tournament_best,
         COALESCE(MAX(CASE WHEN is_tournament = 0 THEN score_sum ELSE 0 END), 0) as odi_best
       FROM (
         SELECT 
           CASE 
             WHEN match_start_date REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN match_start_date 
             WHEN match_start_date REGEXP '^[0-9]{2}-[0-9]{2}-[0-9]{4}$' THEN DATE_FORMAT(STR_TO_DATE(match_start_date, '%d-%m-%Y'), '%Y-%m-%d')
             ELSE match_start_date 
           END AS nkey,
           is_tournament,
           SUM(CAST(score AS UNSIGNED)) AS score_sum,
           SUM(CAST(total_fours AS UNSIGNED)) AS fours_sum,
           SUM(CAST(total_sixes AS UNSIGNED)) AS sixes_sum
         FROM mr_score_each_match 
         WHERE mr_id = ?
         GROUP BY nkey, is_tournament
       ) t`,
      [mrId],
    );

    const totals = mrTotals[0];
    const [existingStats] = await connection.execute(
      `SELECT best_score, tournament_best_score, odi_best_score FROM mr_stats WHERE mr_id = ?`,
      [mrId],
    );
    const currentBestScore =
      existingStats.length > 0 ? parseInt(existingStats[0].best_score) || 0 : 0;
    const currentTournamentBest =
      existingStats.length > 0
        ? parseInt(existingStats[0].tournament_best_score) || 0
        : 0;
    const currentOdiBest =
      existingStats.length > 0
        ? parseInt(existingStats[0].odi_best_score) || 0
        : 0;
    const newBestScore = Math.max(
      currentBestScore,
      parseInt(totals.best_score) || 0,
    );
    const newTournamentBest = Math.max(
      currentTournamentBest,
      parseInt(totals.tournament_best) || 0,
    );
    const newOdiBest = Math.max(currentOdiBest, parseInt(totals.odi_best) || 0);

    await connection.execute(
      `INSERT INTO mr_stats 
       (mr_id, total_matches, total_score, total_fours, total_sixes, best_score, tournament_best_score, odi_best_score) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE 
         total_matches = VALUES(total_matches),
         total_score = VALUES(total_score),
         total_fours = VALUES(total_fours),
         total_sixes = VALUES(total_sixes),
         best_score = VALUES(best_score),
         tournament_best_score = VALUES(tournament_best_score),
         odi_best_score = VALUES(odi_best_score)`,
      [
        mrId,
        parseInt(totals.total_matches) || 0,
        parseInt(totals.total_score) || 0,
        parseInt(totals.total_fours) || 0,
        parseInt(totals.total_sixes) || 0,
        newBestScore,
        newTournamentBest,
        newOdiBest,
      ],
    );

    // Create notification
    const notificationId = uuidv4();
    await connection.execute(
      `INSERT INTO notifications (id, message, company_name) 
       VALUES (?, ?, ?)`,
      [
        notificationId,
        `${formattedTime1}:  ${mrExist.name} has Scored ${NotifyPoints} Runs - ${mrExist.team_name}`,
        mrExist.business_unit,
      ],
    );

    await connection.commit();

    // Fetch all data needed for socket payloads in parallel after commit
    const [
      [updatedMrRows],
      [mrScoreRows],
      [mrUploadRows],
      [updatedMatchResultRows],
      [updatedMatchRows],
      [notificationRows],
    ] = await Promise.all([
      // MR row + aggregated stats
      connection.execute(
        `SELECT m.*,
           COALESCE(s.total_matches, 0) AS total_matches,
           COALESCE(s.total_score, 0)   AS total_score,
           COALESCE(s.total_fours, 0)   AS total_fours,
           COALESCE(s.total_sixes, 0)   AS total_sixes,
           COALESCE(s.best_score, 0)    AS best_score,
           COALESCE(s.tournament_best_score, 0) AS tournament_best_score,
           COALESCE(s.odi_best_score, 0)        AS odi_best_score
         FROM mrs m
         LEFT JOIN mr_stats s ON m.id = s.mr_id
         WHERE m.id = ?`,
        [mrId],
      ),
      // MrScoreEachMatch — equivalent of MongoDB's mrExist.MrScoreEachMatch array
      connection.execute(
        `SELECT * FROM mr_score_each_match WHERE mr_id = ? ORDER BY match_start_date ASC`,
        [mrId],
      ),
      // MRUploadedData — equivalent of MongoDB's mrExist.MRUploadedData array
      connection.execute(
        `SELECT * FROM mr_uploads WHERE mr_id = ? ORDER BY date_of_upload ASC`,
        [mrId],
      ),
      // Latest match result for this match
      connection.execute(
        `SELECT * FROM match_results WHERE match_id = ? AND start_date = ?`,
        [matchId, matchKey],
      ),
      // Full match row
      connection.execute(
        `SELECT * FROM matches WHERE id = ?`,
        [matchId],
      ),
      // Notification we just inserted
      connection.execute(
        `SELECT * FROM notifications WHERE id = ?`,
        [notificationId],
      ),
    ]);

    // Build mrPayload matching the full MongoDB MR document shape (field names + nested arrays)
    const mrRow = updatedMrRows[0] || {};

    const mrScoreEachMatch = mrScoreRows.map((r) => ({
      _id: r.id,
      Score: r.score,
      TotalFours: r.total_fours,
      TotalSixes: r.total_sixes,
      MatchDate: r.match_date,
      matchStartDate: r.match_start_date,
      matchEndDate: r.match_end_date,
      OpponentName: r.opponent_name || "",
      TimeOfUpload: r.time_of_upload,
      DateOfCreation: r.date_of_creation || "",
      isTournament: r.is_tournament === 1,
    }));

    const mrUploadedData = mrUploadRows.map((r) => ({
      _id: r.id,
      DrName: r.doctor_name,
      Specility: r.speciality,
      MOBNO: r.mobile_number,
      ScCode: r.sc_code,
      BrandName: r.brand_name,
      Points: r.points,
      NoRxns: r.no_rxns,
      RxnDuration: r.rxn_duration,
      PrescriptionImage: r.prescription_image,
      DateOfUpload: r.date_of_upload,
      matchStartDate: r.match_start_date || "",
      matchEndDate: r.match_end_date || "",
      TimeOfUpload: r.time_of_upload,
      isTournament: r.is_tournament === 1,
      Status: r.status,
      DateOfCreation: r.date_of_creation || "",
    }));

    const mrPayload = {
      _id: mrRow.id,
      USERNAME: mrRow.name,
      TEAMNAME: mrRow.team_name,
      BUSINESSUNIT: mrRow.business_unit,
      TotalScore: mrRow.total_score,
      TotalFours: mrRow.total_fours,
      TotalSixes: mrRow.total_sixes,
      TotalMatches: mrRow.total_matches,
      BestScore: mrRow.best_score,
      TournamentBestScore: mrRow.tournament_best_score,
      OdiBestScore: mrRow.odi_best_score,
      MrScoreEachMatch: mrScoreEachMatch,
      MRUploadedData: mrUploadedData,
    };

    // Build matchPayload matching MongoDB's full match document shape
    const matchRow = updatedMatchRows[0] || {};
    const resultRow = updatedMatchResultRows[0] || null;
    const matchPayload = {
      _id: matchRow.id,
      teamA: matchRow.team_a,
      teamB: matchRow.team_b,
      startDate: matchRow.start_date,
      endDate: matchRow.end_date,
      isTournament: matchRow.is_tournament === 1,
      creatorRole: matchRow.creator_role,
      creatorId: matchRow.creator_id,
      MatchResult: resultRow
        ? [
            {
              startDate: resultRow.start_date,
              teamAScore: resultRow.team_a_score,
              teamBScore: resultRow.team_b_score,
              winner: resultRow.winner,
              Result: resultRow.result,
              isTournament: resultRow.is_tournament === 1,
            },
          ]
        : [],
    };

    // Build notificationPayload matching MongoDB Notification document shape
    const notifRow = notificationRows[0] || {};
    const notificationPayload = {
      _id: notifRow.id,
      Message: notifRow.message,
      CompanyName: notifRow.company_name,
    };

    // Emit socket events with debug logging
    const io = getIo();
    if (!io) {
      console.error("❌ Socket not initialized — skipping emit");
    } else {
      console.log("✅ Emitting sockets");
      io.emit("Scores_Updated", mrPayload);
      io.emit("Match_Score_Updated", matchPayload);
      io.emit("Notification_Send", notificationPayload);
    }

    // Response structure matches MongoDB exactly
    const MRUploadedData = {
      DrName: Name || "",
      Specility: Specility || "",
      MOBNO: MOBNO || "",
      ScCode: ScCode || "",
      BrandName: BrandName,
      Points: brandPoints,
      NoRxns: NoRxns,
      RxnDuration: RxnDuration,
      PrescriptionImage: PrescriptionImage,
      DateOfUpload: DateOfUpload,
      matchStartDate: matchStartDate,
      matchEndDate: matchEndDate,
      TimeOfUpload: formattedTime1,
      isTournament: matchExist.is_tournament === 1,
      Status: "Pending",
      DateOfCreation: dateOfCreation,
    };

    res.status(200).json({
      message: "Updated Store successfully",
      success: true,
      MRUploadedData: MRUploadedData,
    });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }
    console.log("UploadPrescription", error);
    return res.status(500).json({
      msg: "Internal Server Error",
      err: error.message,
    });
  } finally {
    if (connection) {
      connection.release();
    }
  }
};


const getProfileMr = async (req, res) => {
  const userId = req.params.id;
  if (!userId) {
    return res.status(400).json({ msg: "Mr Not Found" });
  }

  const pool = getPool();
  let connection;

  try {
    connection = await pool.getConnection();

    const [mrRows, flmRows, slmRows, tlmRows] = await Promise.all([
      connection.execute(
        `SELECT m.id, m.mr_emp_id, m.name, m.email, m.hq, m.region, m.zone, m.business_unit,
                m.team_name, m.is_match_on, m.current_match_id, m.doj, m.profile_image,
                m.flm_id, m.created_at, m.updated_at,
                COALESCE(s.total_matches,0) total_matches,
                COALESCE(s.total_score,0) total_score,
                COALESCE(s.total_fours,0) total_fours,
                COALESCE(s.total_sixes,0) total_sixes,
                COALESCE(s.best_score,0) best_score,
                COALESCE(s.tournament_best_score,0) tournament_best_score,
                COALESCE(s.odi_best_score,0) odi_best_score
         FROM mrs m
         LEFT JOIN mr_stats s ON s.mr_id = m.id
         WHERE m.id = ?
         LIMIT 1`,
        [userId]
      ).then(([r]) => r),

      connection.execute(
        `SELECT * FROM flms WHERE id = ? LIMIT 1`,
        [userId]
      ).then(([r]) => r),

      connection.execute(
        `SELECT * FROM slms WHERE id = ? LIMIT 1`,
        [userId]
      ).then(([r]) => r),

      connection.execute(
        `SELECT * FROM tlms WHERE id = ? LIMIT 1`,
        [userId]
      ).then(([r]) => r),
    ]);

    let userExist = null;
    let userType = null;

    if (mrRows.length) {
      userExist = mrRows[0];
      userType = "Mr";
    } 
    // else if (flmRows.length) {
    //   userExist = flmRows[0];
    //   userType = "Flm";
    // } 
    else if (flmRows.length) {
  const row = flmRows[0];
  userType = "Flm";

  // ✅ Get MRs under this FLM
  const [mrChildRows] = await connection.execute(
    `SELECT id FROM mrs WHERE flm_id = ?`,
    [row.id]
  );

  const Mrs = mrChildRows.map(r => r.id);

  // ✅ Optional: get match records (if you have table like user_match_records)
  const [matchRecords] = await connection.execute(
    `SELECT * FROM user_match_records 
     WHERE user_id = ? AND role = 'FLM'
     ORDER BY match_start_date ASC`,
    [row.id]
  );

  const EachMatchRecord = matchRecords.map(r => ({
    _id: r.id,
    score: r.score,
    totalFours: r.total_fours,
    totalSixes: r.total_sixes,
    matchStartDate: r.match_start_date,
    isTournament: !!r.is_tournament
  }));

  // ✅ FINAL STRUCTURE (Mongo match)
  userExist = {
    _id: row.id,
    FLMEmpID: row.flm_emp_id ?? "",
    BDMName: row.name ?? "",
    Password: row.password ?? "",
    ZONE: row.zone ?? "",
    TeamName: row.team_name ?? "",
    BillClickCount: row.bill_click_count ?? 0,
    BillSizeCount: row.bill_size_count ?? 0,
    Mrs,
    EachMatchRecord,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    BUSINESSUNIT: row.business_unit ?? ""
  };
}
    // else if (slmRows.length) {
    //   userExist = slmRows[0];
    //   userType = "Slm";
    // } 
    else if (slmRows.length) {
  const row = slmRows[0];
  userType = "Slm";

  // ✅ Get FLMs under this SLM
  const [flmChildRows] = await connection.execute(
    `SELECT id FROM flms WHERE slm_id = ?`,
    [row.id]
  );

  const Flm = flmChildRows.map(r => r.id);

  // ✅ Get match records (same logic as FLM)
  const [matchRecords] = await connection.execute(
    `SELECT * FROM user_match_records 
     WHERE user_id = ? AND role = 'SLM'
     ORDER BY match_start_date ASC`,
    [row.id]
  );

  // Helper for DD-MM-YYYY
  const toDDMMYYYY = (val) => {
    if (!val) return "";
    const d = new Date(val);
    if (isNaN(d.getTime())) return val;
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = d.getFullYear();
    return `${day}-${month}-${year}`;
  };

  const EachMatchRecord = matchRecords.map(r => ({
    score: String(r.score ?? "0"),
    startDate: toDDMMYYYY(r.match_start_date),
    isTournament: !!r.is_tournament,
    _id: r.id
  }));

  // ✅ FINAL STRUCTURE (Mongo match)
  userExist = {
    _id: row.id,
    SLMEmpID: row.slm_emp_id ?? "",
    SLMName: row.name ?? "",
    Password: row.password ?? "",
    HQ: row.hq ?? "",
    ZONE: row.zone ?? "",
    BillClickCount: row.bill_click_count ?? 0,
    BillSizeCount: row.bill_size_count ?? 0,
    TeamName: row.team_name ?? "",
    Flm,
    EachMatchRecord,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    BUSINESSUNIT: row.business_unit ?? ""
  };
}
    else if (tlmRows.length) {
      userExist = tlmRows[0];
      userType = "Tlm";
    }

    if (!userExist) {
      return res.status(400).json({ msg: "User Not Exist...!!!" });
    }

    let last5Matches = null;
    let MrScoreEachMatch = [];
    let lastMatchRecord = [];

    if (userType === "Mr") {

      const [matchRows, lastMatchRows, scoreRows] = await Promise.all([

        connection.execute(
          `SELECT m.id, m.team_a, m.team_b, m.start_date, m.end_date, m.is_tournament, m.created_at,
                  r.team_a_score, r.team_b_score, r.winner,
                  s.score mr_score
           FROM matches m
           INNER JOIN (
             SELECT match_id, MAX(start_date) start_date
             FROM match_results
             GROUP BY match_id
           ) latest ON latest.match_id = m.id
           INNER JOIN match_results r
             ON r.match_id = latest.match_id AND r.start_date = latest.start_date
           LEFT JOIN mr_score_each_match s
             ON s.match_id = m.id AND s.mr_id = ?
           WHERE (m.team_a = ? OR m.team_b = ?)
           ORDER BY m.created_at DESC
           LIMIT 15`,
          [userId, userExist.team_name, userExist.team_name]
        ).then(([r]) => r),

        connection.execute(
          `SELECT match_id
           FROM mr_last_match_records
           WHERE mr_id = ?
           ORDER BY sequence_order ASC`,
          [userId]
        ).then(([r]) => r),

        connection.execute(
          `SELECT *
           FROM mr_score_each_match
           WHERE mr_id = ?
           ORDER BY match_start_date ASC`,
          [userId]
        ).then(([r]) => r),

      ]);

      // After line 999 (Promise.all resolved):
// console.log("matchRows count:", matchRows.length);
// console.log("matchRows sample:", JSON.stringify(matchRows.slice(0,3), null, 2));


      lastMatchRecord = lastMatchRows.map(r => r.match_id);

      const toDDMMYYYY = (val) => {
        if (!val) return "";
        const d = new Date(val);
        if (isNaN(d.getTime())) return val;
        const day = String(d.getDate()).padStart(2, "0");
        const month = String(d.getMonth() + 1).padStart(2, "0");
        const year = d.getFullYear();
        return `${day}-${month}-${year}`;
      };

      MrScoreEachMatch = scoreRows.map(row => ({
        Score: String(row.score ?? "0"),
        TotalFours: String(row.total_fours ?? "0"),
        TotalSixes: String(row.total_sixes ?? "0"),
        MatchDate: toDDMMYYYY(row.match_date),
        matchStartDate: toDDMMYYYY(row.match_start_date),
        matchEndDate: toDDMMYYYY(row.match_end_date),
        OpponentName: row.opponent_name || "",
        TimeOfUpload: row.time_of_upload || "",
        DateOfCreation: row.created_at
          ? new Date(row.created_at).toISOString().slice(0, 10)
          : "",
        isTournament: !!row.is_tournament,
        _id: row.id
      }));

      const parseDDMMYYYY = (dateStr) => {
        if (!dateStr) return null;
        const [day, month, year] = String(dateStr).split("-");
        return new Date(year, month - 1, day);
      };

      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const endedMatches = matchRows.filter(m => {
        const endDate = parseDDMMYYYY(m.end_date);
        if (!endDate || isNaN(endDate)) return false;
        endDate.setHours(0, 0, 0, 0);
        return endDate <= today;
      });
      last5Matches = endedMatches.slice(0,5).map(m => {

        const isTeamA = m.team_a === userExist.team_name;

        const teamScore = isTeamA
          ? parseInt(m.team_a_score) || 0
          : parseInt(m.team_b_score) || 0;

        const opponentScore = isTeamA
          ? parseInt(m.team_b_score) || 0
          : parseInt(m.team_a_score) || 0;

        let isWin = false;
        let isDraw = false;

        if (m.winner === "Draw") isDraw = true;
        else if (m.winner === "Team A win" && isTeamA) isWin = true;
        else if (m.winner === "Team B win" && !isTeamA) isWin = true;

        return {
          mrScore: parseInt(m.mr_score) || 0,
          isWin,
          isDraw,
          matchDate: m.start_date,
          teamScore,
          opponentScore,
          teamName: userExist.team_name,
          opponentTeam: isTeamA ? m.team_b : m.team_a,
          isTournament: !!m.is_tournament,
          matchEndDate: m.end_date,
          isUnplayed: m.mr_score == null
        };
      });

      const row = userExist;

      // userExist = {
      //   _id: row.id,
      //   MRID: row.mr_emp_id ?? "",
      //   USERNAME: row.name ?? "",
      //   email: row.email ?? "",
      //   HQ: row.hq ?? "",
      //   REGION: row.region ?? "",
      //   ZONE: row.zone ?? "",
      //   BUSINESSUNIT: row.business_unit ?? "",
      //   TEAMNAME: row.team_name ?? "",
      //   profileImage: row.profile_image ?? "",
      //   isMatchOn: !!row.is_match_on,
      //   currentMatchId: row.current_match_id ?? "",
      //   DOJ: row.doj ?? "",
      //   TotalMatches: row.total_matches,
      //   TotalScore: row.total_score,
      //   TotalFours: row.total_fours,
      //   TotalSixes: row.total_sixes,
      //   BestScore: row.best_score,
      //   TournamentBestScore: row.tournament_best_score,
      //   OdiBestScore: row.odi_best_score,
      //   MrScoreEachMatch,
      //   lastMatchRecord,
      //   createdAt: row.created_at,
      //   updatedAt: row.updated_at
      // };
      userExist = {
  _id: row.id,
  MRID: row.mr_emp_id ?? "",
  USERNAME: row.name ?? "",
  email: row.email ?? "",
  HQ: row.hq ?? "",
  REGION: row.region ?? "",
  ZONE: row.zone ?? "",
  BUSINESSUNIT: row.business_unit ?? "",
  TEAMNAME: row.team_name ?? "",
  profileImage: row.profile_image ?? "",
  isMatchOn: !!row.is_match_on,
  currentMatchId: row.current_match_id ?? "",
  DOJ: row.doj ?? "",

  // ✅ NOW MATCHES MONGO (strings)
  TotalMatches: String(row.total_matches ?? "0"),
  TotalScore: String(row.total_score ?? "0"),
  TotalFours: String(row.total_fours ?? "0"),
  TotalSixes: String(row.total_sixes ?? "0"),
  BestScore: String(row.best_score ?? "0"),
  TournamentBestScore: String(row.tournament_best_score ?? "0"),
  OdiBestScore: String(row.odi_best_score ?? "0"),

  MrScoreEachMatch,
  lastMatchRecord,
  createdAt: row.created_at,
  updatedAt: row.updated_at
};
    }

    return res.status(200).json({
      success: true,
      message: "Profile Data Fetched Successfully",
      data: [userExist],
      userType,
      last5Matches
    });

  } catch (error) {
    console.error("getProfileMr error:", error);
    return res.status(500).json({
      msg: "Internal Server Error",
      err: error.message
    });
  } finally {
    if (connection) connection.release();
  }
};

// /**
//  * Get profile for a user by id (MR, FLM, SLM, or TLM).
//  * GET /profile/:id
//  * Optimized: parallel lookups for the 4 roles; for MR, one query for last matches + results + mr_score.
//  */
// const getProfileMr = async (req, res) => {
//   const userId = req.params.id;
//   if (!userId) {
//     return res.status(400).json({ msg: "Mr Not Found" });
//   }
//   const pool = getPool();
//   let connection;
//   try {
//     connection = await pool.getConnection();
//     const [mrRows, flmRows, slmRows, tlmRows] = await Promise.all([
//       connection.execute(
//         `SELECT m.id, m.mr_emp_id, m.name, m.email, m.hq, m.region, m.zone, m.business_unit, m.team_name, m.is_match_on, m.current_match_id, m.doj, m.profile_image, m.flm_id, m.created_at, m.updated_at,
//                 COALESCE(s.total_matches, 0) AS total_matches, COALESCE(s.total_score, 0) AS total_score, COALESCE(s.total_fours, 0) AS total_fours, COALESCE(s.total_sixes, 0) AS total_sixes,
//                 COALESCE(s.best_score, 0) AS best_score, COALESCE(s.tournament_best_score, 0) AS tournament_best_score, COALESCE(s.odi_best_score, 0) AS odi_best_score
//          FROM mrs m
//          LEFT JOIN mr_stats s ON s.mr_id = m.id
//          WHERE m.id = ? LIMIT 1`,
//         [userId]
//       ).then(([r]) => r),
//       connection.execute(
//         `SELECT id, flm_emp_id, business_unit, name, hq, region, zone, team_name, profile_image, bill_click_count, bill_size_count, slm_id, created_at, updated_at 
//          FROM flms WHERE id = ? LIMIT 1`,
//         [userId]
//       ).then(([r]) => r),
//       connection.execute(
//         `SELECT id, slm_emp_id, business_unit, name, hq, region, zone, team_name, profile_image, bill_click_count, bill_size_count, tlm_id, created_at, updated_at 
//          FROM slms WHERE id = ? LIMIT 1`,
//         [userId]
//       ).then(([r]) => r),
//       connection.execute(
//         `SELECT id, tlm_emp_id, business_unit, name, hq, zone, team_name, profile_image, bill_click_count, bill_size_count, admin_id, created_at, updated_at 
//          FROM tlms WHERE id = ? LIMIT 1`,
//         [userId]
//       ).then(([r]) => r),
//     ]);

//     let userExist = null;
//     let userType = null;
//     if (mrRows.length > 0) {
//       userExist = mrRows[0];
//       userType = "Mr";
//     } else if (flmRows.length > 0) {
//       userExist = flmRows[0];
//       userType = "Flm";
//     } else if (slmRows.length > 0) {
//       userExist = slmRows[0];
//       userType = "Slm";
//     } else if (tlmRows.length > 0) {
//       userExist = tlmRows[0];
//       userType = "Tlm";
//     }

//     if (!userExist) {
//       return res.status(400).json({ msg: "User Not Exist...!!!" });
//     }

//     let last5Matches = null;
//     let lastMatchRecord = [];
//     let MrScoreEachMatch = [];
//     if (userType === "Mr") {
//       const [matchRows, lastMatchRows, scoreRows] = await Promise.all([
//         userExist.team_name
//           ? connection.execute(
//               `SELECT m.id, m.team_a, m.team_b, m.start_date, m.end_date, m.is_tournament, m.created_at,
//                       r.team_a_score, r.team_b_score, r.winner,
//                       s.score AS mr_score
//                FROM matches m
//                INNER JOIN (SELECT match_id, MAX(start_date) AS start_date FROM match_results GROUP BY match_id) latest ON latest.match_id = m.id
//                INNER JOIN match_results r ON r.match_id = latest.match_id AND r.start_date = latest.start_date
//                LEFT JOIN mr_score_each_match s ON s.match_id = m.id AND s.mr_id = ?
//                WHERE (m.team_a = ? OR m.team_b = ?)
//                ORDER BY m.created_at DESC
//                LIMIT 15`,
//               [userId, userExist.team_name, userExist.team_name]
//             ).then(([r]) => r)
//           : Promise.resolve([]),
//         connection.execute(
//           `SELECT match_id FROM mr_last_match_records WHERE mr_id = ? ORDER BY sequence_order ASC, created_at ASC`,
//           [userId]
//         ).then(([r]) => r),
//         connection.execute(
//           `SELECT id, score, total_fours, total_sixes, match_date, match_start_date, match_end_date, opponent_name, time_of_upload, is_tournament, created_at 
//            FROM mr_score_each_match WHERE mr_id = ? ORDER BY match_start_date ASC, created_at ASC`,
//           [userId]
//         ).then(([r]) => r),
//       ]);
//       lastMatchRecord = (lastMatchRows || []).map((row) => row.match_id);
//       MrScoreEachMatch = (scoreRows || []).map((row) => ({
//         Score: String(row.score ?? "0"),
//         TotalFours: String(row.total_fours ?? "0"),
//         TotalSixes: String(row.total_sixes ?? "0"),
//         MatchDate: row.match_date || "",
//         matchStartDate: row.match_start_date || "",
//         matchEndDate: row.match_end_date || "",
//         OpponentName: row.opponent_name || "",
//         TimeOfUpload: row.time_of_upload || "",
//         DateOfCreation: row.created_at ? (row.created_at instanceof Date ? row.created_at.toISOString().slice(0, 10) : String(row.created_at).slice(0, 10)) : "",
//         isTournament: !!row.is_tournament,
//         _id: row.id,
//       }));
//       if (userExist.team_name) {
//         const ended = matchRows.filter((m) => isDateOnOrBeforeToday(m.end_date));
//         const last5 = ended.slice(0, 5);
//         last5Matches = last5.map((m) => {
//           const isTeamA = m.team_a === userExist.team_name;
//           const teamScore = parseInt(isTeamA ? m.team_a_score : m.team_b_score) || 0;
//           const opponentScore = parseInt(isTeamA ? m.team_b_score : m.team_a_score) || 0;
//           let isWin = false;
//           let isDraw = false;
//           if (m.winner === "Draw") isDraw = true;
//           else if (m.winner === "Team A win" && isTeamA) isWin = true;
//           else if (m.winner === "Team B win" && !isTeamA) isWin = true;
//           return {
//             mrScore: parseInt(m.mr_score) || 0,
//             isWin,
//             isDraw,
//             matchDate: m.start_date,
//             teamScore,
//             opponentScore,
//             teamName: userExist.team_name,
//             opponentTeam: isTeamA ? m.team_b : m.team_a,
//             isTournament: !!m.is_tournament,
//             matchEndDate: m.end_date,
//             isUnplayed: m.mr_score == null,
//           };
//         });
//       }
//     }

//     if (userType === "Mr") {
//       userExist.lastMatchRecord = lastMatchRecord;
//       userExist.MrScoreEachMatch = MrScoreEachMatch;
//     } else {
//       // Non-MR: match Mongoose response shape (Mongo schema field names + EachMatchRecord)
//       const roleForRecords = userType === "Flm" ? "FLM" : userType === "Slm" ? "SLM" : "TLM";
//       let eachMatchRows = [];
//       try {
//         const [rows] = await connection.execute(
//           `SELECT score, match_start_date, is_tournament FROM user_match_records 
//            WHERE user_id = ? AND role = ? ORDER BY match_start_date ASC, created_at ASC`,
//           [userId, roleForRecords]
//         );
//         eachMatchRows = rows || [];
//       } catch (_) {
//         eachMatchRows = [];
//       }
//       const EachMatchRecord = (eachMatchRows || []).map((row) => ({
//         score: String(row.score ?? "0"),
//         startDate: row.match_start_date || "",
//         isTournament: !!row.is_tournament,
//       }));

//       const row = userExist;
//       if (userType === "Flm") {
//         userExist = {
//           _id: row.id,
//           FLMEmpID: row.flm_emp_id ?? "",
//           BUSINESSUNIT: row.business_unit ?? "",
//           BDMName: row.name ?? "",
//           HQ: row.hq ?? "",
//           REGION: row.region ?? "",
//           ZONE: row.zone ?? "",
//           TeamName: row.team_name ?? "",
//           profileImage: row.profile_image ?? "",
//           BillClickCount: row.bill_click_count ?? 0,
//           BillSizeCount: row.bill_size_count ?? 0,
//           EachMatchRecord,
//           createdAt: row.created_at,
//           updatedAt: row.updated_at,
//         };
//       } else if (userType === "Slm") {
//         userExist = {
//           _id: row.id,
//           SLMEmpID: row.slm_emp_id ?? "",
//           BUSINESSUNIT: row.business_unit ?? "",
//           SLMName: row.name ?? "",
//           HQ: row.hq ?? "",
//           REGION: row.region ?? "",
//           ZONE: row.zone ?? "",
//           TeamName: row.team_name ?? "",
//           profileImage: row.profile_image ?? "",
//           BillClickCount: row.bill_click_count ?? 0,
//           BillSizeCount: row.bill_size_count ?? 0,
//           EachMatchRecord,
//           createdAt: row.created_at,
//           updatedAt: row.updated_at,
//         };
//       } else {
//         userExist = {
//           _id: row.id,
//           TLMEmpID: row.tlm_emp_id ?? "",
//           BUSINESSUNIT: row.business_unit ?? "",
//           TLMName: row.name ?? "",
//           HQ: row.hq ?? "",
//           ZONE: row.zone ?? "",
//           TeamName: row.team_name ?? "",
//           profileImage: row.profile_image ?? "",
//           BillClickCount: row.bill_click_count ?? 0,
//           BillSizeCount: row.bill_size_count ?? 0,
//           EachMatchRecord,
//           createdAt: row.created_at,
//           updatedAt: row.updated_at,
//         };
//       }
//     }

//     return res.status(200).json({
//       success: true,
//       message: "Profile Data Fetched Successfully",
//       data: [userExist],
//       userType,
//       last5Matches,
//     });
//   } catch (error) {
//     console.error("getProfileMr error:", error);
//     return res.status(500).json({ msg: "Internal Server Error", err: error.message });
//   } finally {
//     if (connection) connection.release();
//   }
// };

/**
 * Reject or approve a prescription upload (manager action).
 * PUT /reject/:id/:mrId  body: { reason, modalTitle }  (modalTitle: 'Approved' | 'Rejected')
 * :id = upload id, :mrId = MR id.
 * Optimized: single transaction, minimal queries; Rejected path subtracts from mr_score_each_match, match_results, user_match_records, then recomputes mr_stats.
 */
const handleRejection = async (req, res) => {
  const { id: uploadId, mrId } = req.params;
  const { reason, modalTitle } = req.body || {};
  let connection;
  try {
    if (modalTitle === "Rejected" && !reason) {
      return res.status(400).json({
        success: false,
        message: "Reason is required for rejection",
      });
    }
    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [uploadRows] = await connection.execute(
      `SELECT id, mr_id, match_id, points, no_rxns, status, date_of_upload 
       FROM mr_uploads WHERE id = ? AND mr_id = ? LIMIT 1`,
      [uploadId, mrId]
    );
    if (uploadRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Upload not found" });
    }
    const upload = uploadRows[0];
    if (upload.status !== "Pending") {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "Upload already processed",
      });
    }

    const modifiedDate = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

    if (modalTitle === "Approved") {
      await connection.execute(
        `UPDATE mr_uploads SET status = 'Approved', reason = ?, modified_date = ? WHERE id = ?`,
        [reason || "", modifiedDate, uploadId]
      );
      await connection.commit();
      const io = getIo();
      if (io) io.emit("Scores_Updated", { mrId });
      return res.status(200).json({
        message: "Approved Successfully",
        success: true,
      });
    }

    // Rejected: update status and subtract scores (only when match_id is set)
    await connection.execute(
      `UPDATE mr_uploads SET status = 'Rejected', reason = ?, modified_date = ? WHERE id = ?`,
      [reason || "", modifiedDate, uploadId]
    );

    const points = parseInt(upload.points) || 0;
    const noRxns = parseInt(upload.no_rxns) || 0;
    const pointsToSubtract = points * noRxns;
    const foursToSubtract = points === 4 ? noRxns : 0;
    const sixesToSubtract = points === 6 ? noRxns : 0;

    if (!upload.match_id) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "Upload has no linked match; cannot reject",
      });
    }

    const [matchRows] = await connection.execute(
      `SELECT id, creator_id, creator_role, team_a, team_b, start_date, is_tournament, room_id 
       FROM matches WHERE id = ? LIMIT 1`,
      [upload.match_id]
    );
    if (matchRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Match not found" });
    }
    const match = matchRows[0];
    const uploadDateStr =
      upload.date_of_upload instanceof Date
        ? upload.date_of_upload.toISOString().slice(0, 10)
        : (upload.date_of_upload && String(upload.date_of_upload).slice(0, 10)) || null;
    const matchKey = toMySQLDate(
      match.is_tournament ? match.start_date : (uploadDateStr || match.start_date)
    );

    // Subtract from mr_score_each_match
    await connection.execute(
      `UPDATE mr_score_each_match 
       SET score = GREATEST(0, CAST(score AS SIGNED) - ?),
           total_fours = GREATEST(0, CAST(total_fours AS SIGNED) - ?),
           total_sixes = GREATEST(0, CAST(total_sixes AS SIGNED) - ?)
       WHERE mr_id = ? AND match_id = ?`,
      [pointsToSubtract, foursToSubtract, sixesToSubtract, mrId, upload.match_id]
    );

    // Resolve team side for this MR in this match
    const [playerRows] = await connection.execute(
      `SELECT player_type, team_side FROM match_players 
       WHERE match_id = ? AND player_id = ? AND role = 'MR' 
         AND player_type IN ('ROOM_PLAYER_A', 'ROOM_PLAYER_B') LIMIT 1`,
      [upload.match_id, mrId]
    );
    const isTeamA =
      (playerRows[0] && (playerRows[0].team_side === "A" || playerRows[0].player_type === "ROOM_PLAYER_A")) || false;
    const isTeamB =
      (playerRows[0] && (playerRows[0].team_side === "B" || playerRows[0].player_type === "ROOM_PLAYER_B")) || false;

    // Subtract from match_results (team A or B)
    const [resRows] = await connection.execute(
      `SELECT id, team_a_score, team_b_score FROM match_results 
       WHERE match_id = ? AND start_date = ? LIMIT 1`,
      [upload.match_id, matchKey]
    );
    if (resRows.length > 0) {
      const r = resRows[0];
      let newA = Math.max(0, (parseInt(r.team_a_score) || 0) - (isTeamA ? pointsToSubtract : 0));
      let newB = Math.max(0, (parseInt(r.team_b_score) || 0) - (isTeamB ? pointsToSubtract : 0));
      const { winner, result: resultText } = getWinnerAndResult(
        newA,
        newB,
        match.team_a,
        match.team_b
      );
      await connection.execute(
        `UPDATE match_results SET team_a_score = ?, team_b_score = ?, winner = ?, result = ? WHERE id = ?`,
        [newA.toString(), newB.toString(), winner, resultText, r.id]
      );
    }

    // Resolve manager and subtract from user_match_records
    let managerId = null;
    let managerRole = null;
    if (isTeamA) {
      managerId = match.creator_id;
      managerRole = match.creator_role;
    } else if (isTeamB && match.room_id) {
      const [altRows] = await connection.execute(
        `SELECT rm.manager_id, rm.role FROM room_managers rm
         INNER JOIN rooms r ON r.id = rm.room_id
         WHERE r.room_id = ? AND rm.manager_type = 'ACCEPTED' AND rm.manager_id != ? LIMIT 1`,
        [match.room_id, match.creator_id]
      );
      if (altRows.length > 0) {
        managerId = altRows[0].manager_id;
        managerRole = altRows[0].role && ["TLM", "SLM", "FLM"].includes(altRows[0].role)
          ? altRows[0].role
          : null;
        if (!managerRole) {
          const [[t]] = await connection.execute(`SELECT id FROM tlms WHERE id = ? LIMIT 1`, [managerId]);
          const [[s]] = await connection.execute(`SELECT id FROM slms WHERE id = ? LIMIT 1`, [managerId]);
          const [[f]] = await connection.execute(`SELECT id FROM flms WHERE id = ? LIMIT 1`, [managerId]);
          if (t) managerRole = "TLM";
          else if (s) managerRole = "SLM";
          else if (f) managerRole = "FLM";
        }
      }
    }
    if (managerId && managerRole) {
      await connection.execute(
        `UPDATE user_match_records 
         SET score = GREATEST(0, CAST(score AS SIGNED) - ?),
             total_fours = GREATEST(0, CAST(total_fours AS SIGNED) - ?),
             total_sixes = GREATEST(0, CAST(total_sixes AS SIGNED) - ?)
         WHERE user_id = ? AND role = ? AND match_id = ?`,
        [pointsToSubtract, foursToSubtract, sixesToSubtract, managerId, managerRole, upload.match_id]
      );
    }

    // Recompute mr_stats for this MR
    const [mrTotals] = await connection.execute(
      `SELECT 
         COUNT(*) as total_matches,
         COALESCE(SUM(score_sum), 0) as total_score,
         COALESCE(SUM(fours_sum), 0) as total_fours,
         COALESCE(SUM(sixes_sum), 0) as total_sixes,
         COALESCE(MAX(score_sum), 0) as best_score,
         COALESCE(MAX(CASE WHEN is_tournament = 1 THEN score_sum ELSE 0 END), 0) as tournament_best,
         COALESCE(MAX(CASE WHEN is_tournament = 0 THEN score_sum ELSE 0 END), 0) as odi_best
       FROM (
         SELECT 
           CASE WHEN match_start_date REGEXP '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN match_start_date 
                WHEN match_start_date REGEXP '^[0-9]{2}-[0-9]{2}-[0-9]{4}$' THEN DATE_FORMAT(STR_TO_DATE(match_start_date, '%d-%m-%Y'), '%Y-%m-%d')
                ELSE match_start_date END AS nkey,
           is_tournament,
           SUM(CAST(score AS UNSIGNED)) AS score_sum,
           SUM(CAST(total_fours AS UNSIGNED)) AS fours_sum,
           SUM(CAST(total_sixes AS UNSIGNED)) AS sixes_sum
         FROM mr_score_each_match WHERE mr_id = ?
         GROUP BY nkey, is_tournament
       ) t`,
      [mrId]
    );
    const totals = mrTotals[0];
    await connection.execute(
      `INSERT INTO mr_stats 
       (mr_id, total_matches, total_score, total_fours, total_sixes, best_score, tournament_best_score, odi_best_score) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE 
         total_matches = VALUES(total_matches),
         total_score = VALUES(total_score),
         total_fours = VALUES(total_fours),
         total_sixes = VALUES(total_sixes),
         best_score = VALUES(best_score),
         tournament_best_score = VALUES(tournament_best_score),
         odi_best_score = VALUES(odi_best_score)`,
      [
        mrId,
        parseInt(totals.total_matches) || 0,
        parseInt(totals.total_score) || 0,
        parseInt(totals.total_fours) || 0,
        parseInt(totals.total_sixes) || 0,
        parseInt(totals.best_score) || 0,
        parseInt(totals.tournament_best) || 0,
        parseInt(totals.odi_best) || 0,
      ]
    );

    await connection.commit();
    const io = getIo();
    if (io) {
      io.emit("Scores_Updated", { mrId });
      io.emit("Match_Score_Updated", { matchId: upload.match_id });
    }
    return res.status(200).json({
      message: "Rejected Successfully",
      success: true,
    });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error("handleRejection error:", error);
    return res.status(500).json({
      success: false,
      msg: "Server Error",
      error: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * Update prescription image for a rejected upload (MR only).
 * PUT /updatePrescriptionImage/:mrId/:uploadId
 * Same validation + response structure as Mongo.
 */
const handleUpdatePrescriptionImage = async (req, res) => {
  let connection;
  try {
    const { mrId, uploadId } = req.params;

    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [mrRows] = await connection.execute(
      `SELECT id FROM mrs WHERE id = ? LIMIT 1`,
      [mrId]
    );
    if (!mrRows.length) {
      await connection.rollback();
      return res.status(404).json({
        success: false,
        message: "MR not found",
      });
    }

    const [uploadRows] = await connection.execute(
      `SELECT *
       FROM mr_uploads
       WHERE id = ? AND mr_id = ?
       LIMIT 1
       FOR UPDATE`,
      [uploadId, mrId]
    );
    if (!uploadRows.length) {
      await connection.rollback();
      return res.status(404).json({
        success: false,
        message: "Upload not found",
      });
    }

    const upload = uploadRows[0];

    if (upload.status !== "Rejected") {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "Can only edit rejected prescriptions",
      });
    }

    if (!req.file) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "No image file uploaded",
      });
    }

    const newFileName = req.file.filename;

   

    // ✅ UPDATE DB
    const [updateResult] = await connection.execute(
      `UPDATE mr_uploads
       SET prescription_image = ?
       WHERE id = ? AND mr_id = ? AND status = 'Rejected'`,
      [newFileName, uploadId, mrId]
    );

    if (!updateResult || updateResult.affectedRows === 0) {
      await connection.rollback();
      return res.status(500).json({
        success: false,
        message: "Internal Server Error",
      });
    }

    await connection.commit();

     // ✅ DELETE OLD IMAGE FILE (Mongo parity: delete first, then DB update)
    const uploadsDir = path.join(__dirname, "..", "uploads");
    const oldFileName = upload.prescription_image;
    if (oldFileName) {
      const oldImagePath = path.join(uploadsDir, oldFileName);
      if (fs.existsSync(oldImagePath)) {
        try {
          fs.unlinkSync(oldImagePath);
        } catch (_) {
          // ignore file delete errors
        }
      }
    }

    // Mirror Mongo behavior: respond with same object reference (no re-select)
    const updatedUpload = { ...upload, prescription_image: newFileName };

    return res.status(200).json({
      success: true,
      message: "Prescription image updated successfully",
      data: {
        newFileName,
        upload: mapUploadRowForResponse(updatedUpload),
      },
    });
  } catch (error) {
    console.error("❌ Update image error (SQL):", error);
    if (connection) {
      try {
        await connection.rollback();
      } catch (_) {
        // ignore rollback errors
      }
    }
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * Resubmit a rejected prescription (MR only).
 * PUT /resubmitPrescription/:mrId/:uploadId
 * Same validation + response structure as Mongo.
 */
const handleResubmit = async (req, res) => {
  let connection;
  try {
    const { mrId, uploadId } = req.params;

    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [mrRows] = await connection.execute(
      `SELECT id FROM mrs WHERE id = ? LIMIT 1`,
      [mrId]
    );
    if (!mrRows.length) {
      await connection.rollback();
      return res.status(404).json({
        success: false,
        message: "MR not found",
      });
    }

    const [uploadRows] = await connection.execute(
      `SELECT *
       FROM mr_uploads
       WHERE id = ? AND mr_id = ?
       LIMIT 1
       FOR UPDATE`,
      [uploadId, mrId]
    );
    if (!uploadRows.length) {
      await connection.rollback();
      return res.status(404).json({
        success: false,
        message: "Upload not found",
      });
    }

    const upload = uploadRows[0];

    // ✅ CHECK IF ALREADY ATTEMPTED
    if ((upload.attempt ?? 0) >= 1) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "Cannot resubmit - maximum attempts reached",
      });
    }

    // ✅ CHECK IF NOT REJECTED
    if (upload.status !== "Rejected") {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "Can only resubmit rejected prescriptions",
      });
    }

    // ✅ UPDATE THE PRESCRIPTION
    const [updateResult] = await connection.execute(
      `UPDATE mr_uploads
       SET status = 'Pending',
           reason = NULL,
           attempt = 1
       WHERE id = ? AND mr_id = ?`,
      [uploadId, mrId]
    );

    if (!updateResult || updateResult.affectedRows === 0) {
      await connection.rollback();
      return res.status(500).json({
        success: false,
        message: "Internal Server Error",
      });
    }

    await connection.commit();

    const updatedUpload = {
      ...upload,
      status: "Pending",
      reason: null,
      attempt: 1,
    };

    // ✅ EMIT SOCKET EVENT FOR REAL-TIME UPDATE
    const io = getIo();
    if (io) {
      io.emit("Prescription_Resubmitted", {
        mrId,
        uploadId,
        upload: mapUploadRowForResponse(updatedUpload),
      });
    }

    return res.status(200).json({
      success: true,
      message: "Prescription resubmitted successfully",
      data: mapUploadRowForResponse(updatedUpload),
    });
  } catch (error) {
    console.error("❌ Resubmit error (SQL):", error);
    if (connection) {
      try {
        await connection.rollback();
      } catch (_) {
        // ignore rollback errors
      }
    }
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * Login MR / SLM / FLM / TLM by emp ID and password.
 * POST /api/login-mr  body: { MRID, PASSWORD }
 * Response structure matches Mongo: success, message, token, userType, ObjmrId, MRID, mrName, MatchId, TeamName, HQ, Region, Zone, BusinessUnit
 */
const loginMr = async (req, res) => {
  let connection;
  try {
    const { MRID, PASSWORD, deviceToken } = req.body;
    console.log("login BODYYYYYYYYYYYYYYYYYY",req.body)

    if (!PASSWORD || !MRID) {
      return res.status(401).send({
        message: "Plz fill all credentials..!!",
        success: false,
      });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    // Upsert device token into mr_device_tokens so push notifications always use the latest token.
    // Called after successful password check for each user type.
    const saveDeviceToken = async (userId, fcmToken) => {
      if (!fcmToken || !userId) return;
      try {
        await connection.execute(
          `INSERT INTO mr_device_tokens (mr_id, token)
           VALUES (?, ?)
           ON DUPLICATE KEY UPDATE
             mr_id = VALUES(mr_id),
             created_at = CURRENT_TIMESTAMP`,
          [userId, fcmToken],
        );
        console.log(`[FCM] Device token saved for user ${userId}`);
      } catch (err) {
        console.error(`[FCM] ❌ Failed to save device token for ${userId}:`, err.message);
      }
    };

    // Resolve user: MR → SLM → FLM → TLM (same order as Mongo), single lookup per type via indexed emp_id
    const [mrRows] = await connection.execute(
      `SELECT id, name, password, current_match_id, team_name, hq, region, zone, business_unit 
       FROM mrs WHERE mr_emp_id = ? LIMIT 1`,
      [MRID],
    );
    if (mrRows.length > 0) {
      const user = mrRows[0];
      if (user.password !== PASSWORD) {
        return res.status(401).send({
          message: "Invalid Credentials Failed to login..!!",
          success: false,
        });
      }
      await connection.execute(
        `INSERT INTO mr_login_logs (mr_id, cnt) SELECT ?, COALESCE(MAX(cnt),0)+1 FROM mr_login_logs WHERE mr_id = ?`,
        [user.id, user.id],
      );
      await saveDeviceToken(user.id, deviceToken);
      const token = jwt.sign(
        { userId: user.id },
        process.env.SECRETKEY || process.env.jwt_secret || "your-secret-key",
        { expiresIn: "1h" },
      );
      return res.status(200).json({
        success: true,
        message: "Login Success",
        token,
        userType: "Mr",
        ObjmrId: user.id,
        MRID,
        mrName: user.name || "",
        MatchId: user.current_match_id || "",
        TeamName: (user.team_name || "").trim(),
        HQ: user.hq || "",
        Region: user.region || "",
        Zone: user.zone || "",
        BusinessUnit: user.business_unit || "",
      });
    }

    const [slmRows] = await connection.execute(
      `SELECT id, name, password, team_name, hq, region, zone, business_unit 
       FROM slms WHERE slm_emp_id = ? LIMIT 1`,
      [MRID],
    );
    if (slmRows.length > 0) {
      const user = slmRows[0];
      if (user.password !== PASSWORD) {
        return res.status(401).send({
          message: "Invalid Credentials Failed to login..!!",
          success: false,
        });
      }
      await connection.execute(
        `INSERT INTO slm_login_logs (slm_id, cnt) SELECT ?, COALESCE(MAX(cnt),0)+1 FROM slm_login_logs WHERE slm_id = ?`,
        [user.id, user.id],
      );
      await saveDeviceToken(user.id, deviceToken);
      const token = jwt.sign(
        { userId: user.id },
        process.env.SECRETKEY || process.env.jwt_secret || "your-secret-key",
        { expiresIn: "1h" },
      );
      return res.status(200).json({
        success: true,
        message: "Login Success",
        token,
        userType: "Slm",
        ObjmrId: user.id,
        MRID,
        mrName: user.name || "",
        MatchId: "",
        TeamName: (user.team_name || "").trim(),
        HQ: user.hq || "",
        Region: user.region || "",
        Zone: user.zone || "",
        BusinessUnit: user.business_unit || "",
      });
    }

    const [flmRows] = await connection.execute(
      `SELECT id, name, password, team_name, hq, region, zone, business_unit 
       FROM flms WHERE flm_emp_id = ? LIMIT 1`,
      [MRID],
    );
    if (flmRows.length > 0) {
      const user = flmRows[0];
      if (user.password !== PASSWORD) {
        return res.status(401).send({
          message: "Invalid Credentials Failed to login..!!",
          success: false,
        });
      }
      await connection.execute(
        `INSERT INTO flm_login_logs (flm_id, cnt) SELECT ?, COALESCE(MAX(cnt),0)+1 FROM flm_login_logs WHERE flm_id = ?`,
        [user.id, user.id],
      );
      await saveDeviceToken(user.id, deviceToken);
      const token = jwt.sign(
        { userId: user.id },
        process.env.SECRETKEY || process.env.jwt_secret || "your-secret-key",
        { expiresIn: "1h" },
      );
      return res.status(200).json({
        success: true,
        message: "Login Success",
        token,
        userType: "Flm",
        ObjmrId: user.id,
        MRID,
        mrName: user.name || "",
        MatchId: "",
        TeamName: (user.team_name || "").trim(),
        HQ: user.hq || "",
        Region: user.region || "",
        Zone: user.zone || "",
        BusinessUnit: user.business_unit || "",
      });
    }

    const [tlmRows] = await connection.execute(
      `SELECT id, name, password, team_name, hq, zone, business_unit 
       FROM tlms WHERE tlm_emp_id = ? LIMIT 1`,
      [MRID],
    );
    if (tlmRows.length > 0) {
      const user = tlmRows[0];
      if (user.password !== PASSWORD) {
        return res.status(401).send({
          message: "Invalid Credentials Failed to login..!!",
          success: false,
        });
      }
      await connection.execute(
        `INSERT INTO tlm_login_logs (tlm_id, cnt) SELECT ?, COALESCE(MAX(cnt),0)+1 FROM tlm_login_logs WHERE tlm_id = ?`,
        [user.id, user.id],
      );
      await saveDeviceToken(user.id, deviceToken);
      const token = jwt.sign(
        { userId: user.id },
        process.env.SECRETKEY || process.env.jwt_secret || "your-secret-key",
        { expiresIn: "1h" },
      );
      return res.status(200).json({
        success: true,
        message: "Login Success",
        token,
        userType: "Tlm",
        ObjmrId: user.id,
        MRID,
        mrName: user.name || "",
        MatchId: "",
        TeamName: (user.team_name || "").trim(),
        HQ: user.hq || "",
        Region: user.region || "",
        Zone: user.zone || "",
        BusinessUnit: user.business_unit || "",
      });
    }

    return res.status(400).json({ msg: "User Not Exist...!!!" });
  } catch (error) {
    console.error("loginMr error:", error);
    return res.status(500).json({
      msg: "Internal Server Error",
      err: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

const getWeeklyLeaderboard = async (req, res) => {
  let connection;
  try {
    const { weekNumber, year, businessUnit } = req.query;

    const weekNum = parseInt(weekNumber, 10);
    const yr = parseInt(year, 10);

    if (!businessUnit || !weekNum || !yr) {
      return res.status(400).json({
        success: false,
        message: "weekNumber, year, businessUnit are required",
      });
    }

    const getISOWeekDates = (yearNum, weekNo) => {
      const jan4 = new Date(yearNum, 0, 4);
      const jan4DayOfWeek = (jan4.getDay() + 6) % 7; // Monday=0 ... Sunday=6
      const week1Monday = new Date(jan4);
      week1Monday.setDate(jan4.getDate() - jan4DayOfWeek);

      const weekStartDate = new Date(week1Monday);
      weekStartDate.setDate(week1Monday.getDate() + (weekNo - 1) * 7);

      const weekEndDate = new Date(weekStartDate);
      weekEndDate.setDate(weekStartDate.getDate() + 5); // Monday..Saturday

      return { weekStartDate, weekEndDate };
    };

    const formatDate = (date) => {
      const day = date.getDate();
      const monthNames = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
      ];
      const month = monthNames[date.getMonth()];
      return `${day} ${month}`;
    };

    const { weekStartDate, weekEndDate } = getISOWeekDates(yr, weekNum);
    const dateRangeLabel = `${formatDate(weekStartDate)} - ${formatDate(weekEndDate)}`;

    // Use UTC day bounds to match Mongo normalization.
    const startUtc = new Date(Date.UTC(weekStartDate.getFullYear(), weekStartDate.getMonth(), weekStartDate.getDate(), 0, 0, 0, 0));
    const endUtc = new Date(Date.UTC(weekEndDate.getFullYear(), weekEndDate.getMonth(), weekEndDate.getDate(), 23, 59, 59, 999));

    const pool = getPool();
    connection = await pool.getConnection();

    // Optimized: date filter in JOIN; TotalMatches from mr_stats (one row per MR).
    const [rows] = await connection.execute(
      `SELECT 
          m.id AS _id,
          m.name AS USERNAME,
          m.team_name AS TEAMNAME,
          COALESCE(SUM(CAST(s.score AS UNSIGNED)), 0) AS TotalScore,
          COALESCE(st.total_matches, 0) AS TotalMatches
        FROM mrs m
        LEFT JOIN mr_stats st ON st.mr_id = m.id
        LEFT JOIN mr_score_each_match s 
          ON s.mr_id = m.id AND s.created_at >= ? AND s.created_at <= ?
        WHERE m.business_unit = ?
        GROUP BY m.id, m.name, m.team_name, st.total_matches
        HAVING TotalScore > 0
        ORDER BY TotalScore DESC`,
      [startUtc, endUtc, businessUnit]
    );

    return res.status(200).json({
      success: true,
      weekNumber: weekNumber,
      year: year,
      weekStartDate: weekStartDate.toISOString().split("T")[0],
      weekEndDate: weekEndDate.toISOString().split("T")[0],
      dateRangeLabel: dateRangeLabel,
      data: rows,
    });
  } catch (error) {
    console.error("❌ Error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * GET /getMonthlyLeaderboard?month=&year=&businessUnit=
 * Same response structure as Mongo: success, month, year, data: [{ _id, USERNAME, TEAMNAME, TotalScore, TotalMatches }]
 */
const getMonthlyLeaderboard = async (req, res) => {
  let connection;
  try {
    const { month, year, businessUnit } = req.query;

    const monthNum = parseInt(month, 10);
    const yr = parseInt(year, 10);

    if (!businessUnit || !monthNum || !yr) {
      return res.status(400).json({
        success: false,
        message: "month, year, businessUnit are required",
      });
    }

    const getMonthDates = (yearNum, monthNo) => {
      const monthStartDate = new Date(yearNum, monthNo - 1, 1);
      const monthEndDate = new Date(yearNum, monthNo, 0);
      return { monthStartDate, monthEndDate };
    };

    const { monthStartDate, monthEndDate } = getMonthDates(yr, monthNum);
    const startUtc = new Date(Date.UTC(monthStartDate.getFullYear(), monthStartDate.getMonth(), monthStartDate.getDate(), 0, 0, 0, 0));
    const endUtc = new Date(Date.UTC(monthEndDate.getFullYear(), monthEndDate.getMonth(), monthEndDate.getDate(), 23, 59, 59, 999));

    const pool = getPool();
    connection = await pool.getConnection();

    // Optimized: date filter in JOIN; TotalMatches from mr_stats (one row per MR).
    const [rows] = await connection.execute(
      `SELECT 
          m.id AS _id,
          m.name AS USERNAME,
          m.team_name AS TEAMNAME,
          COALESCE(SUM(CAST(s.score AS UNSIGNED)), 0) AS TotalScore,
          COALESCE(st.total_matches, 0) AS TotalMatches
        FROM mrs m
        LEFT JOIN mr_stats st ON st.mr_id = m.id
        LEFT JOIN mr_score_each_match s 
          ON s.mr_id = m.id AND s.created_at >= ? AND s.created_at <= ?
        WHERE m.business_unit = ?
        GROUP BY m.id, m.name, m.team_name, st.total_matches
        HAVING TotalScore > 0
        ORDER BY TotalScore DESC`,
      [startUtc, endUtc, businessUnit]
    );

    return res.status(200).json({
      success: true,
      month: month,
      year: year,
      data: rows,
    });
  } catch (error) {
    console.error("❌ getMonthlyLeaderboard error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * GET /getWeeklyTeamLeaderboard?weekNumber=&year=&businessUnit=
 * Aggregates by team_name: sum of weekly scores; TotalMatches = representative all-time count per team (max of MRs in team).
 * Same response structure as Mongo: success, weekNumber, year, weekStartDate, weekEndDate, dateRangeLabel, data: [{ TeamName, TotalScore, TotalMatches }]
 */
const getWeeklyTeamLeaderboard = async (req, res) => {
  let connection;
  try {
    const { weekNumber, year, businessUnit } = req.query;

    const weekNum = parseInt(weekNumber, 10);
    const yr = parseInt(year, 10);

    if (!businessUnit || !weekNum || !yr) {
      return res.status(400).json({
        success: false,
        message: "weekNumber, year, businessUnit are required",
      });
    }

    const getISOWeekDates = (yearNum, weekNo) => {
      const jan4 = new Date(yearNum, 0, 4);
      const jan4DayOfWeek = (jan4.getDay() + 6) % 7;
      const week1Monday = new Date(jan4);
      week1Monday.setDate(jan4.getDate() - jan4DayOfWeek);
      const weekStartDate = new Date(week1Monday);
      weekStartDate.setDate(week1Monday.getDate() + (weekNo - 1) * 7);
      const weekEndDate = new Date(weekStartDate);
      weekEndDate.setDate(weekStartDate.getDate() + 5);
      return { weekStartDate, weekEndDate };
    };

    const formatDate = (date) => {
      const day = date.getDate();
      const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      return `${day} ${monthNames[date.getMonth()]}`;
    };

    const { weekStartDate, weekEndDate } = getISOWeekDates(yr, weekNum);
    const dateRangeLabel = `${formatDate(weekStartDate)} - ${formatDate(weekEndDate)}`;
    const startUtc = new Date(Date.UTC(weekStartDate.getFullYear(), weekStartDate.getMonth(), weekStartDate.getDate(), 0, 0, 0, 0));
    const endUtc = new Date(Date.UTC(weekEndDate.getFullYear(), weekEndDate.getMonth(), weekEndDate.getDate(), 23, 59, 59, 999));

    const pool = getPool();
    connection = await pool.getConnection();

    const [rows] = await connection.execute(
      `SELECT 
          m.team_name AS TeamName,
          COALESCE(SUM(CAST(s.score AS UNSIGNED)), 0) AS TotalScore,
          MAX(COALESCE(st.total_matches, 0)) AS TotalMatches
        FROM mrs m
        LEFT JOIN mr_stats st ON st.mr_id = m.id
        LEFT JOIN mr_score_each_match s 
          ON s.mr_id = m.id AND s.created_at >= ? AND s.created_at <= ?
        WHERE m.business_unit = ? AND m.team_name IS NOT NULL AND TRIM(m.team_name) != ''
        GROUP BY m.team_name
        HAVING TotalScore > 0
        ORDER BY TotalScore DESC`,
      [startUtc, endUtc, businessUnit]
    );

    return res.status(200).json({
      success: true,
      weekNumber: weekNumber,
      year: year,
      weekStartDate: weekStartDate.toISOString().split("T")[0],
      weekEndDate: weekEndDate.toISOString().split("T")[0],
      dateRangeLabel: dateRangeLabel,
      data: rows,
    });
  } catch (error) {
    console.error("❌ getWeeklyTeamLeaderboard error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * GET /getMonthlyTeamLeaderboard?month=&year=&businessUnit=
 * Aggregates by team_name: sum of monthly scores; TotalMatches from mr_stats (max per team).
 * Same response structure as Mongo: success, month, year, data: [{ TeamName, TotalScore, TotalMatches }]
 */
const getMonthlyTeamLeaderboard = async (req, res) => {
  let connection;
  try {
    const { month, year, businessUnit } = req.query;

    const monthNum = parseInt(month, 10);
    const yr = parseInt(year, 10);

    if (!businessUnit || !monthNum || !yr) {
      return res.status(400).json({
        success: false,
        message: "month, year, businessUnit are required",
      });
    }

    const getMonthDates = (yearNum, monthNo) => {
      const monthStartDate = new Date(yearNum, monthNo - 1, 1);
      const monthEndDate = new Date(yearNum, monthNo, 0);
      return { monthStartDate, monthEndDate };
    };

    const { monthStartDate, monthEndDate } = getMonthDates(yr, monthNum);
    const startUtc = new Date(Date.UTC(monthStartDate.getFullYear(), monthStartDate.getMonth(), monthStartDate.getDate(), 0, 0, 0, 0));
    const endUtc = new Date(Date.UTC(monthEndDate.getFullYear(), monthEndDate.getMonth(), monthEndDate.getDate(), 23, 59, 59, 999));

    const pool = getPool();
    connection = await pool.getConnection();

    const [rows] = await connection.execute(
      `SELECT 
          m.team_name AS TeamName,
          COALESCE(SUM(CAST(s.score AS UNSIGNED)), 0) AS TotalScore,
          MAX(COALESCE(st.total_matches, 0)) AS TotalMatches
        FROM mrs m
        LEFT JOIN mr_stats st ON st.mr_id = m.id
        LEFT JOIN mr_score_each_match s 
          ON s.mr_id = m.id AND s.created_at >= ? AND s.created_at <= ?
        WHERE m.business_unit = ? AND m.team_name IS NOT NULL AND TRIM(m.team_name) != ''
        GROUP BY m.team_name
        HAVING TotalScore > 0
        ORDER BY TotalScore DESC`,
      [startUtc, endUtc, businessUnit]
    );

    return res.status(200).json({
      success: true,
      month: month,
      year: year,
      data: rows,
    });
  } catch (error) {
    console.error("❌ getMonthlyTeamLeaderboard error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * GET /getCaptainDetails/:id
 * Captain = SLM / FLM / TLM. Returns TotalMatches, userWinCount, userLossCount, userDrawCount
 * for all past matches where the captain's team is team_a or team_b. All captains of the same
 * team see the same data. Same response structure as Mongo.
 */
const GetCaptainDetails = async (req, res) => {
  let connection;
  try {
    const id = req.params.id;
    if (!id) {
      return res.status(400).json({ success: false, message: "id is required" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    const [captainRows] = await connection.execute(
      `SELECT id, team_name FROM slms WHERE id = ?
       UNION ALL SELECT id, team_name FROM flms WHERE id = ?
       UNION ALL SELECT id, team_name FROM tlms WHERE id = ?
       LIMIT 1`,
      [id, id, id]
    );
    if (!captainRows.length) {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    const captainTeamName = (captainRows[0].team_name || "").trim();
    if (!captainTeamName) {
      return res.status(200).json({
        success: true,
        message: "No match details found",
        TotalMatches: 0,
        userWinCount: 0,
        userLossCount: 0,
        userDrawCount: 0,
      });
    }

    // All matches where this captain's team is team_a or team_b (all captains of same team see same data).
    const [matchRows] = await connection.execute(
      `SELECT id, start_date, team_a, team_b FROM matches m
       WHERE (TRIM(m.team_a) = ? OR TRIM(m.team_b) = ?)`,
      [captainTeamName, captainTeamName]
    );

    const matchIds = matchRows.map((r) => r.id);
    let resultsByMatch = {};
    if (matchIds.length > 0) {
      const placeholders = matchIds.map(() => "?").join(",");
      const [resultRows] = await connection.execute(
        `SELECT match_id, start_date, winner, result, team_a_score, team_b_score
         FROM match_results WHERE match_id IN (${placeholders})`,
        matchIds
      );
      for (const r of resultRows) {
        const nDate = normalizeDateForCompare(r.start_date);
        const key = `${r.match_id}\t${nDate || r.start_date || ""}`;
        if (!resultsByMatch[key]) resultsByMatch[key] = r;
      }
    }

    connection.release();
    connection = null;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    let TotalMatches = 0;
    let userWinCount = 0;
    let userLossCount = 0;
    let userDrawCount = 0;

    const seenWldMatchIds = new Set();
    for (const row of matchRows) {
      const startDateObj = parseMatchStartDate(row.start_date);
      if (!startDateObj || startDateObj >= today) continue;

      TotalMatches++;

      const teamA = (row.team_a || "").trim();
      const teamB = (row.team_b || "").trim();
      if (captainTeamName !== teamA && captainTeamName !== teamB) continue;
      if (seenWldMatchIds.has(row.id)) continue;
      seenWldMatchIds.add(row.id);

      const matchNormDate = normalizeDateForCompare(row.start_date);
      const resultKey = `${row.id}\t${matchNormDate || row.start_date || ""}`;
      const resultRow = resultsByMatch[resultKey];
      const teamAScore = resultRow ? (parseInt(resultRow.team_a_score, 10) || 0) : 0;
      const teamBScore = resultRow ? (parseInt(resultRow.team_b_score, 10) || 0) : 0;
      const hasResult = resultRow && (resultRow.team_a_score != null || resultRow.team_b_score != null);

      if (!hasResult) {
        userDrawCount++;
        continue;
      }

      if (teamAScore === teamBScore) {
        userDrawCount++;
        continue;
      }

      const winner = (resultRow.winner || "").trim().toLowerCase();
      const resultTeam = (resultRow.result || "").trim();
      const teamAWin = winner === "team a win" || resultTeam === teamA;
      const teamBWin = winner === "team b win" || resultTeam === teamB;
      const teamAWinsByScore = teamAScore > teamBScore;
      const teamBWinsByScore = teamBScore > teamAScore;

      if (teamAWin || (!teamBWin && teamAWinsByScore)) {
        if (captainTeamName === teamA) userWinCount++;
        else if (captainTeamName === teamB) userLossCount++;
      } else if (teamBWin || (!teamAWin && teamBWinsByScore)) {
        if (captainTeamName === teamB) userWinCount++;
        else if (captainTeamName === teamA) userLossCount++;
      }
    }

    return res.status(200).json({
      success: true,
      message: matchRows.length === 0 ? "No match details found" : "Data fetched successfully",
      TotalMatches,
      userWinCount,
      userLossCount,
      userDrawCount,
    });
  } catch (error) {
    console.error("GetCaptainDetails error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

/**
 * GET /onlyGetMatchId/:mrId
 * Returns match IDs where: MR is in the match's room (room_players), MR's team is team_a or team_b,
 * and today (IST) is within [start_date, end_date]. Same response structure as Mongo.
 */
const GetMatchIdMr = async (req, res) => {
  let connection;
  try {
    const mrId = req.params.mrId;
    if (!mrId) {
      return res.status(400).json({ success: false, message: "mrId is required" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    // Resolve MR by PK or employee-id — get the canonical PK used in relational tables
    const [mrRows] = await connection.execute(
      "SELECT id, team_name FROM mrs WHERE id = ? OR mr_emp_id = ? LIMIT 1",
      [mrId, mrId]
    );
    if (!mrRows.length) {
      connection.release();
      connection = null;
      return res.status(404).json({ success: false, message: "MR not found" });
    }
    const mrPk = mrRows[0].id;
    const teamName = (mrRows[0].team_name || "").trim();
    if (!teamName) {
      connection.release();
      connection = null;
      return res.status(404).json({
        success: false,
        message: "No matches found in lastMatchRecord",
      });
    }

    // Mirror Mongo: only consider matches in the MR's lastMatchRecord list
    const [lastMatchRows] = await connection.execute(
      "SELECT match_id FROM mr_last_match_records WHERE mr_id = ? ORDER BY sequence_order ASC",
      [mrPk]
    );
    const lastMatchIds = (lastMatchRows || []).map(function (r) { return r.match_id; }).filter(Boolean);

    if (lastMatchIds.length === 0) {
      connection.release();
      connection = null;
      return res.status(404).json({
        success: false,
        message: "No matches found in lastMatchRecord",
      });
    }

    // Build IN clause safely (no template literal interpolation)
    const inClause = lastMatchIds.map(function () { return "?"; }).join(",");
    const sql =
      "SELECT DISTINCT m.id, m.start_date, m.end_date FROM matches m " +
      "INNER JOIN rooms r ON r.room_id = m.room_id " +
      "INNER JOIN room_players rp ON rp.room_id = r.id AND rp.player_id = ? " +
      "AND (rp.player_type = 'PLAYER' OR rp.player_type IS NULL) " +
      "WHERE m.id IN (" + inClause + ") " +
      "AND (TRIM(m.team_a) = ? OR TRIM(m.team_b) = ?) " +
      "AND m.start_date IS NOT NULL AND m.end_date IS NOT NULL";

    const params = [mrPk].concat(lastMatchIds).concat([teamName, teamName]);
    const [candidateRows] = await connection.execute(sql, params);

    connection.release();
    connection = null;

    // Filter to only matches where today (IST) is within [start_date, end_date]
    const matchIds = candidateRows
      .filter(function (row) { return isTodayInRange(row.start_date, row.end_date); })
      .map(function (row) { return row.id; });

    if (matchIds.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No matching matchIds found",
      });
    }

    return res.status(200).json({
      success: true,
      matchIds: matchIds,
    });
  } catch (error) {
    console.error("GetMatchIdMr error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

/**
 * GET /MatchDataFetch/:mrId
 * Resolve user by mrId (MR/FLM/SLM/TLM), then return all matches with roomPlayers, roomPlayersA/B, membersAccepted, MatchResult.
 * Same response structure as Mongo.
 */
const fetchMatchData = async (req, res) => {
  let connection;
  try {
    const mrId = req.params.mrId;
    if (!mrId) {
      return res.status(400).json({ message: "mrId is required" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    const [userRows] = await connection.execute(
      `(SELECT id FROM mrs WHERE id = ? LIMIT 1)
       UNION ALL (SELECT id FROM flms WHERE id = ? LIMIT 1)
       UNION ALL (SELECT id FROM slms WHERE id = ? LIMIT 1)
       UNION ALL (SELECT id FROM tlms WHERE id = ? LIMIT 1)`,
      [mrId, mrId, mrId, mrId]
    );
    if (!userRows || userRows.length === 0) {
      return res.status(404).json({ message: "User not found" });
    }

    const [matchRows] = await connection.execute(
      `SELECT m.id, m.creator_id, m.creator_role, m.team_a, m.team_b, m.start_date, m.end_date, m.room_id, m.is_tournament, r.id AS room_pk
       FROM matches m
       LEFT JOIN rooms r ON r.room_id = m.room_id`
    );

    const matchIds = matchRows.map((r) => r.id);
    const roomPks = [...new Set(matchRows.map((r) => r.room_pk).filter(Boolean))];

    let roomPlayersByRoom = {};
    let roomPlayersAByMatch = {};
    let roomPlayersBByMatch = {};
    let membersByRoom = {};
    let matchResultsByMatch = {};

    if (roomPks.length > 0) {
      const rpPlaceholders = roomPks.map(() => "?").join(",");
      const [rpRows] = await connection.execute(
        `SELECT room_id, player_id FROM room_players WHERE room_id IN (${rpPlaceholders}) AND player_type = 'PLAYER'`,
        roomPks
      );
      for (const r of rpRows) {
        if (!roomPlayersByRoom[r.room_id]) roomPlayersByRoom[r.room_id] = [];
        roomPlayersByRoom[r.room_id].push(r.player_id);
      }

      const [rmRows] = await connection.execute(
        `SELECT room_id, manager_id FROM room_managers WHERE room_id IN (${rpPlaceholders}) AND manager_type = 'ACCEPTED'`,
        roomPks
      );
      for (const r of rmRows) {
        if (!membersByRoom[r.room_id]) membersByRoom[r.room_id] = [];
        membersByRoom[r.room_id].push(r.manager_id);
      }
    }

    if (matchIds.length > 0) {
      const mpPlaceholders = matchIds.map(() => "?").join(",");
      const [mpRows] = await connection.execute(
        `SELECT match_id, player_id, team_side, player_type FROM match_players WHERE match_id IN (${mpPlaceholders})`,
        matchIds
      );
      for (const r of mpRows) {
        if (!roomPlayersAByMatch[r.match_id]) roomPlayersAByMatch[r.match_id] = [];
        if (!roomPlayersBByMatch[r.match_id]) roomPlayersBByMatch[r.match_id] = [];
        const isA = r.team_side === "A" || r.player_type === "ROOM_PLAYER_A";
        const isB = r.team_side === "B" || r.player_type === "ROOM_PLAYER_B";
        if (isA) roomPlayersAByMatch[r.match_id].push(r.player_id);
        if (isB) roomPlayersBByMatch[r.match_id].push(r.player_id);
      }

      const [resRows] = await connection.execute(
        `SELECT id, match_id, start_date, team_a_score, team_b_score, winner, result, is_tournament FROM match_results WHERE match_id IN (${mpPlaceholders})`,
        matchIds
      );
      for (const r of resRows) {
        if (!matchResultsByMatch[r.match_id]) matchResultsByMatch[r.match_id] = [];
        matchResultsByMatch[r.match_id].push({
          // startDate: r.start_date,
          startDate: r.start_date
  ? new Date(r.start_date)
      .toLocaleDateString("en-GB")
      .split("/")
      .join("-")
  : "",
          teamAScore: r.team_a_score != null ? String(r.team_a_score) : "",
          teamBScore: r.team_b_score != null ? String(r.team_b_score) : "",
          isTournament: Boolean(r.is_tournament),
          _id: r.id,
          Result: r.result || "",
          winner: r.winner || "",
        });
      }
    }

    connection.release();
    connection = null;

    const matchData = matchRows.map((row) => {
      const roomPk = row.room_pk || null;
      const roomPlayers = roomPk ? (roomPlayersByRoom[roomPk] || []) : [];
      const roomPlayersA = roomPlayersAByMatch[row.id] || [];
      const roomPlayersB = roomPlayersBByMatch[row.id] || [];
      const membersAccepted = roomPk ? (membersByRoom[roomPk] || []) : [];
      const MatchResult = matchResultsByMatch[row.id] || [];
      return {
        _id: row.id,
        creatorId: row.creator_id,
        creatorRole: row.creator_role,
        teamA: row.team_a,
        teamB: row.team_b,
        startDate: row.start_date,
        endDate: row.end_date,
        roomId: row.room_id,
        isTournament: Boolean(row.is_tournament),
        roomPlayers: roomPlayersA.concat(roomPlayersB),
        roomPlayersA,
        roomPlayersB,
        membersAccepted,
        MatchResult,
        DateOfCreation: row.start_date,
        __v: 0,
      };
    });

    return res.status(200).json(matchData);
  } catch (error) {
    console.error("fetchMatchData error:", error);
    if (connection) connection.release();
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

/**
 * GET /getTournamentMatchData/:mrId
 * Tournament summary for one MR: Matches, Runs, TotalSixes, TotalFours, BestScore.
 * Same response structure as Mongo. Uses mr_score_each_match (tournament only) + mr_stats for best scores.
 */
const GetTournamentDataSummary = async (req, res) => {
  let connection;
  try {
    const mrId = req.params.mrId;
    if (!mrId) {
      return res.status(400).json({ success: false, message: "mrId is required" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    const [rows] = await connection.execute(
      `SELECT
        COUNT(s.id) AS Matches,
        COALESCE(SUM(CAST(s.score AS SIGNED)), 0) AS Runs,
        COALESCE(SUM(CAST(s.total_sixes AS SIGNED)), 0) AS TotalSixes,
        COALESCE(SUM(CAST(s.total_fours AS SIGNED)), 0) AS TotalFours,
        st.tournament_best_score,
        st.odi_best_score
       FROM mrs m
       LEFT JOIN mr_score_each_match s ON s.mr_id = m.id AND s.is_tournament = 1
       LEFT JOIN mr_stats st ON st.mr_id = m.id
       WHERE m.id = ?
       GROUP BY m.id, st.tournament_best_score, st.odi_best_score`,
      [mrId]
    );

    connection.release();
    connection = null;

    if (!rows || rows.length === 0) {
      return res.status(404).json({ success: false, message: "MR Not Found" });
    }

    const r = rows[0];
    const Matches = Number(r.Matches) || 0;
    const Runs = Number(r.Runs) || 0;
    const TotalSixes = Number(r.TotalSixes) || 0;
    const TotalFours = Number(r.TotalFours) || 0;
    const BestScore =
      Matches === 0
        ? parseFloat(r.odi_best_score) || 0
        : parseFloat(r.tournament_best_score) || 0;

    return res.status(200).json({
      success: true,
      data: {
        Matches,
        Runs,
        TotalSixes,
        TotalFours,
        BestScore,
      },
    });
  } catch (error) {
    console.error("GetTournamentDataSummary error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

/**
 * GET /getMrRank/:companyName
 * MR rank by business unit: list MRs with USERNAME, TEAMNAME, TotalScore, TotalMatches, ZONE, HQ, profileImage.
 * Same response structure as Mongo. Sorted by TotalScore DESC. Uses mrs + mr_stats.
 */
const getMrRank = async (req, res) => {
  let connection;
  try {
    const companyName = req.params.companyName;
    if (!companyName) {
      return res.status(400).json({ success: false, message: "companyName is required" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    const [rows] = await connection.execute(
      `SELECT m.id, m.name, m.team_name, m.zone, m.hq,
              COALESCE(st.total_score, 0) AS total_score,
              COALESCE(st.total_matches, 0) AS total_matches
       FROM mrs m
       LEFT JOIN mr_stats st ON st.mr_id = m.id
       WHERE m.business_unit = ?
       ORDER BY COALESCE(st.total_score, 0) DESC`,
      [companyName]
    );

    connection.release();
    connection = null;

    const data = (rows || []).map((r) => ({
      _id: r.id,
      USERNAME: r.name || "",
      TEAMNAME: r.team_name || "",
      ZONE: r.zone || "",
      HQ: r.hq || "",
      TotalMatches: Number(r.total_matches) || 0,
      TotalScore: Number(r.total_score) || 0,
    }));

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("getMrRank error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  }
};

/**
 * GET /getAllTeamRank
 * Team rank: combine MR stats by TEAMNAME, normalize MatchesCount to max, sort by teamScore DESC.
 * Same response structure as Mongo, but backed by existing mrs + mr_stats tables (no *_match_records tables).
 */
const getAllTeamRank = async (req, res) => {
  let connection;
  try {
    const pool = getPool();
    connection = await pool.getConnection();

    const [rows] = await connection.execute(
      `SELECT
         COALESCE(m.team_name, '') AS TeamName,
         COALESCE(SUM(st.total_score), 0) AS teamScore,
         COALESCE(SUM(st.total_matches), 0) AS MatchesCount
       FROM mrs m
       LEFT JOIN mr_stats st ON st.mr_id = m.id
       GROUP BY m.team_name
       ORDER BY teamScore DESC`
    );

    connection.release();
    connection = null;

    const combined = rows || [];
    const highestMatchCount =
      combined.length > 0
        ? Math.max(...combined.map((t) => Number(t.MatchesCount) || 0), 0)
        : 0;

    const sortedTeamScores = combined.map((t) => ({
      TeamName: t.TeamName || "",
      teamScore: Number(t.teamScore) || 0,
      MatchesCount: highestMatchCount,
    }));

    return res.status(200).json({
      success: true,
      data: sortedTeamScores,
    });
  } catch (error) {
    console.error("getAllTeamRank error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

const fetchedBrandName = async (req, res) => {
  let connection;
  try {
    const pool = getPool();
    connection = await pool.getConnection();

    const [rows] = await connection.execute(
      `SELECT id, brand_name, points FROM brands`
    );

    if (!rows || rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Brand Not Found",
      });
    }

    const brandData = rows.map((r) => ({
      _id: r.id,
      BrandName: r.brand_name || "",
      Points: r.points || 0,
    }));

    return res.status(200).json(brandData);
  } catch (error) {
    console.error("fetchedBrandName error:", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * GET /getAllTournamentMatchDataTeamWise
 * Team-wise tournament summary (Matches, Runs, TotalSixes, TotalFours, BestScore), same response as Mongo.
 * Uses mrs + mr_score_each_match; groups by team_name.
 */
const getAllTournamentMatchDataTeamWise = async (req, res) => {
  let connection;
  try {
    const pool = getPool();
    connection = await pool.getConnection();

    const [rows] = await connection.execute(
      `SELECT
         COALESCE(m.team_name, '') AS TeamName,
         COALESCE(COUNT(CASE WHEN s.is_tournament = 1 THEN 1 END), 0) AS Matches,
         COALESCE(SUM(CASE WHEN s.is_tournament = 1 THEN CAST(s.score AS SIGNED) ELSE 0 END), 0) AS Runs,
         COALESCE(SUM(CASE WHEN s.is_tournament = 1 THEN CAST(s.total_sixes AS SIGNED) ELSE 0 END), 0) AS TotalSixes,
         COALESCE(SUM(CASE WHEN s.is_tournament = 1 THEN CAST(s.total_fours AS SIGNED) ELSE 0 END), 0) AS TotalFours,
         COALESCE(MAX(CASE WHEN s.is_tournament = 1 THEN CAST(s.score AS SIGNED) ELSE NULL END), 0) AS BestScore
       FROM mrs m
       LEFT JOIN mr_score_each_match s ON s.mr_id = m.id
       GROUP BY m.team_name
       ORDER BY Runs DESC`
    );

    connection.release();
    connection = null;

    const data = (rows || []).map((r) => ({
      TeamName: r.TeamName || "",
      Matches: Number(r.Matches) || 0,
      Runs: Number(r.Runs) || 0,
      TotalSixes: Number(r.TotalSixes) || 0,
      TotalFours: Number(r.TotalFours) || 0,
      BestScore: Number(r.BestScore) || 0,
    }));

    return res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("getAllTournamentMatchDataTeamWise error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

/**
 * GET /getOdiMatchData/:mrId
 * ODI summary for one MR: TotalMatches, TotalScore, TotalSixes, TotalFours, BestScore.
 * Same response structure as Mongo GetOdiMatchSummary. Uses mr_score_each_match (ODI only) + mr_stats for best scores.
 */
const GetOdiMatchSummary = async (req, res) => {
  let connection;
  try {
    const mrId = req.params.mrId;
    if (!mrId) {
      return res
        .status(400)
        .json({ success: false, message: "mrId is required" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    const [rows] = await connection.execute(
      `SELECT
         COUNT(s.id) AS Matches,
         COALESCE(SUM(CAST(s.score AS SIGNED)), 0) AS Runs,
         COALESCE(SUM(CAST(s.total_sixes AS SIGNED)), 0) AS TotalSixes,
         COALESCE(SUM(CAST(s.total_fours AS SIGNED)), 0) AS TotalFours,
         st.tournament_best_score,
         st.odi_best_score
       FROM mrs m
       LEFT JOIN mr_score_each_match s ON s.mr_id = m.id AND (s.is_tournament = 0 OR s.is_tournament IS NULL)
       LEFT JOIN mr_stats st ON st.mr_id = m.id
       WHERE m.id = ?
       GROUP BY m.id, st.tournament_best_score, st.odi_best_score`,
      [mrId]
    );

    connection.release();
    connection = null;

    if (!rows || rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "MR Not Found" });
    }

    const r = rows[0];
    const Matches = Number(r.Matches) || 0;
    const TotalScore = Number(r.Runs) || 0;
    const TotalSixes = Number(r.TotalSixes) || 0;
    const TotalFours = Number(r.TotalFours) || 0;
    const BestScore = Number(r.odi_best_score) || 0;

    return res.status(200).json({
      success: true,
      data: {
        TotalMatches: Matches,
        TotalScore,
        TotalSixes,
        TotalFours,
        BestScore,
      },
    });
  } catch (error) {
    console.error("GetOdiMatchSummary error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

const UploadProfilePhoto = async (req, res) => {
  let connection;
  try {
    const playerId = req.params.Id;
    if (!playerId) {
      return res
        .status(400)
        .json({ success: false, message: "User Not Exists!" });
    }

    if (!req.file) {
      return res
        .status(400)
        .json({ success: false, message: "No file uploaded" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    const resolved = await findUserById(connection, playerId);
    if (!resolved) {
      connection.release();
      connection = null;
      return res
        .status(400)
        .json({ success: false, message: "User Not Exists!" });
    }

    const uploadsDir = path.join(__dirname, "..", "uploads");
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    // Delete old profile image if present
    if (resolved.row.profile_image) {
      const oldFilePath = path.join(uploadsDir, resolved.row.profile_image);
      if (fs.existsSync(oldFilePath)) {
        try {
          fs.unlinkSync(oldFilePath);
        } catch (_) {
          // ignore file delete errors
        }
      }
    }

    await connection.execute(
      `UPDATE ${resolved.table} SET profile_image = ? WHERE id = ?`,
      [req.file.filename, playerId]
    );

    connection.release();
    connection = null;

    return res.status(200).json({
      success: true,
      message: "Profile photo updated successfully",
      fileName: req.file.filename,
      imageUrl: `/uploads/${req.file.filename}`,
    });
  } catch (error) {
    console.error("UploadProfilePhoto error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: error.message || "Internal Server Error",
    });
  }
};



const DeleteProfilePhoto = async (req, res) => {
  let connection;
  try {
    const playerId = req.params.Id;
    if (!playerId) {
      return res
        .status(400)
        .json({ success: false, message: "User Not Exists!" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    const resolved = await findUserById(connection, playerId);
    if (!resolved) {
      connection.release();
      connection = null;
      return res
        .status(404)
        .json({ success: false, message: "User Not Exists!" });
    }

    if (!resolved.row.profile_image) {
      connection.release();
      connection = null;
      return res
        .status(400)
        .json({ success: false, message: "No profile image to delete" });
    }

    const uploadsDir = path.join(__dirname, "..", "uploads");
    const oldFilePath = path.join(uploadsDir, resolved.row.profile_image);
    if (fs.existsSync(oldFilePath)) {
      try {
        fs.unlinkSync(oldFilePath);
      } catch (_) {
        // ignore file delete errors
      }
    }

    await connection.execute(
      `UPDATE ${resolved.table} SET profile_image = NULL WHERE id = ?`,
      [playerId]
    );

    connection.release();
    connection = null;

    return res.status(200).json({
      success: true,
      message: "Profile image deleted successfully",
    });
  } catch (error) {
    console.error("DeleteProfilePhoto error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: error.message || "Internal Server Error",
    });
  }
};

module.exports = {
  handleUploadPrescriptionData,
  handleRejection,
  handleUpdatePrescriptionImage,
  handleResubmit,
  getProfileMr,
  loginMr,
  getWeeklyLeaderboard,
  getMonthlyLeaderboard,
  getWeeklyTeamLeaderboard,
  getMonthlyTeamLeaderboard,
  GetCaptainDetails,
  GetMatchIdMr,
  fetchMatchData,
  GetTournamentDataSummary,
  getMrRank,
  getAllTeamRank,
  fetchedBrandName,
  getAllTournamentMatchDataTeamWise,
  GetOdiMatchSummary,
  UploadProfilePhoto,
  DeleteProfilePhoto,
};
