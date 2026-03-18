const { getPool } = require("../config/db");
const { formatToDDMMYYYY } = require("../utils/dateUtils");
const xlsx = require("xlsx");
const jwt = require("jsonwebtoken");
const { v4: uuidv4 } = require("uuid");
const schedule = require("node-schedule");
const admin = require("firebase-admin");

const tomorrowMatchAlert = [
  "Stay focused and ready to shine in the upcoming match!",
  "Tomorrow’s match will test your skills. Be ready to give your best performance!",
  "Exciting Match Ahead Tomorrow! All the Best",
  "Get ready for tomorrow's match! The field awaits your skills. Make sure your'e all set!",
  "The field is calling! Tomorrow, you’ll take your marketing skills to the next level. Get ready!",
  "Tomorrow's match is fast approaching, and it's your time to shine on the field.",
];

const getRandomString = (array) => array[Math.floor(Math.random() * array.length)];

// Optional: use if WebSocket is initialized (same as Mongo version)
const getIo = () => {
  try {
    return require("../WebSocket").getIo();
  } catch (_) {
    return null;
  }
};
const getRooms = () => (require("../WebSocket").getRooms ? require("../WebSocket").getRooms() : {});

/**
 * Create Admin - Optimized SQL version
 * POST /api/create-admin
 */
const handleAdminCreation = async (req, res) => {
  let connection;
  try {
    const { Name, AdminId, Password, Gender, MobileNumber, role, BusinessUnit } = req.body;

    // Validate required fields
    if (!AdminId || !Password) {
      return res.status(400).json({
        msg: "AdminId and Password are required",
        success: false,
      });
    }

    // connection = await pool.getConnection();
    const pool = getPool();
connection = await pool.getConnection();

    await connection.beginTransaction();

    // Check if AdminId already exists (using index for fast lookup)
    const [existingAdmin] = await connection.execute(
      `SELECT id FROM admins WHERE admin_id = ? LIMIT 1`,
      [AdminId]
    );

    if (existingAdmin.length > 0) {
      await connection.rollback();
      return res.status(400).json({
        msg: "AdminId Already Exists",
        success: false,
      });
    }

    // Insert new admin
    const adminId = uuidv4();
    const [result] = await connection.execute(
      `INSERT INTO admins (id, admin_id, name, password, gender, mobile_number, role, business_unit, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Active')`,
      [
        adminId,
        AdminId,
        Name || "",
        Password,
        Gender || null,
        MobileNumber || null,
        role || "1",
        BusinessUnit || null,
      ]
    );

    await connection.commit();

    // Fetch created admin
    const [newAdmin] = await connection.execute(
      `SELECT * FROM admins WHERE id = ?`,
      [adminId]
    );

    return res.status(200).json({
      success: true,
      newAdmin: newAdmin[0],
    });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error("Error in handleAdminCreation:", error);
    return res.status(500).json({
      msg: "Internal Server Error",
      err: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * Admin Login - Optimized SQL version (Admin only)
 * POST /api/admin-login
 */
const handleAdminLogin = async (req, res) => {
  let connection;
  try {
    const { ID, PASSWORD } = req.body;

    if (!ID || !PASSWORD) {
      return res.status(400).json({
        msg: "ID and Password are required",
        success: false,
      });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    // Check only admin table (using indexed admin_id for fast lookup)
    const [users] = await connection.execute(
      `SELECT id, admin_id, name, password, role, gender, mobile_number, business_unit, status, 
              super_admin_count, bill_click_count, bill_size_count, created_at, updated_at
       FROM admins 
       WHERE admin_id = ? 
       LIMIT 1`,
      [ID]
    );

    if (users.length === 0) {
      return res.status(400).json({
        msg: "User Not Found",
        success: false,
      });
    }

    const user = users[0];

    // Verify password
    if (user.password !== PASSWORD) {
      return res.status(400).json({
        msg: "Password is Incorrect",
        success: false,
      });
    }

    // Generate JWT token
    const token = jwt.sign(
      { id: user.id, role: user.role },
      process.env.SECRETKEY || "your-secret-key"
    );

    // Return user data (excluding password)
    const { password: _, ...userWithoutPassword } = user;

    return res.status(200).json({
      msg: "Login successful",
      success: true,
      user: userWithoutPassword,
      token,
      name: user.name,
      userType: "Admin",
    });
  } catch (error) {
    console.error("Error in handleAdminLogin:", error);
    return res.status(500).json({
      msg: "Internal Server Error",
      errMsg: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};


/**
 * Excel Sheet Upload - Optimized SQL version with transactions and batch operations
 * POST /api/upload-excelSheet-admin/:id
 */
const handleExcelsheetUpload = async (req, res) => {
  let connection;
  try {
    const adminId = req.params.id;

    if (!req.file || !req.file.path) {
      return res.status(400).json({
        error: "Excel sheet missing",
        success: false,
      });
    }

    // Read Excel file
    const workbook = xlsx.readFile(req.file.path);
    const sheetName = workbook.SheetNames[0];
    const sheetData = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

    if (!sheetData || sheetData.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Data Missing",
      });
    }

    const pool = getPool();

    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Verify admin exists
    const [admin] = await connection.execute(
      `SELECT id FROM admins WHERE id = ? LIMIT 1`,
      [adminId]
    );

    if (admin.length === 0) {
      await connection.rollback();
      return res.status(400).json({
        msg: "Admin Not Found",
        success: false,
      });
    }

    const successCount = { tlm: 0, slm: 0, flm: 0, mr: 0 };
    const errorMessages = [];

    // Process rows with optimized batch operations
    for (let i = 0; i < sheetData.length; i++) {
      const row = sheetData[i];
      const rowNumber = i + 2;

      try {
        const teamName = (row.TeamName || row.TEAMNAME)?.toString().trim();

        if (!teamName) {
          console.log(`⏭️ Row ${rowNumber}: Skipping - No TeamName`);
          continue;
        }

        // Process TLM (must be processed first as it's the top of hierarchy)
        const tlmId = row.TLMID?.toString().trim();
        let tlmIdForSlm = null; // Store TLM ID for linking SLM later

        if (tlmId) {
          const tlmName = row.TLMNAME?.toString().trim() || null;
          const tlmPassword = row.TLMPASSWORD?.toString().trim() || tlmId;
          const tlmHQ = row.TLMHQ?.toString().trim() || null;
          const tlmZone = row.TLMZONE?.toString().trim() || null;
          const tlmBusinessUnit = row.TLMBUSINESSUNIT?.toString().trim() || null;

          // Check if TLM exists
          const [existingTlm] = await connection.execute(
            `SELECT id FROM tlms WHERE tlm_emp_id = ? LIMIT 1`,
            [tlmId]
          );

          if (existingTlm.length > 0) {
            // Update existing TLM
            await connection.execute(
              `UPDATE tlms 
               SET name = COALESCE(?, name),
                   password = ?,
                   hq = COALESCE(?, hq),
                   zone = COALESCE(?, zone),
                   team_name = ?,
                   business_unit = COALESCE(?, business_unit),
                   admin_id = COALESCE(?, admin_id),
                   updated_at = CURRENT_TIMESTAMP
               WHERE tlm_emp_id = ?`,
              [tlmName, tlmPassword, tlmHQ, tlmZone, teamName, tlmBusinessUnit, adminId, tlmId]
            );
            tlmIdForSlm = existingTlm[0].id;
            console.log(`✅ TLM Updated: ${tlmId}`);
          } else {
            // Insert new TLM
            const newTlmId = uuidv4();
            await connection.execute(
              `INSERT INTO tlms (id, tlm_emp_id, name, password, hq, zone, team_name, business_unit, admin_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [newTlmId, tlmId, tlmName, tlmPassword, tlmHQ, tlmZone, teamName, tlmBusinessUnit, adminId]
            );
            tlmIdForSlm = newTlmId;
            successCount.tlm++;
            console.log(`✅ TLM Created: ${tlmId}`);
          }
        }

        // Process SLM
        const slmId = row.SLMID?.toString().trim();
        let slmIdForFlm = null; // Store SLM ID for linking FLM later

        if (slmId) {
          const slmName = row.SLMNAME?.toString().trim() || null;
          const slmPassword = row.SLMPASSWORD?.toString().trim() || slmId;
          const slmHQ = row.SLMHQ?.toString().trim() || null;
          const slmRegion = row.SLMREGION?.toString().trim() || null;
          const slmZone = row.SLMZONE?.toString().trim() || null;
          const slmBusinessUnit = row.SLMBUSINESSUNIT?.toString().trim() || null;

          // Check if SLM exists
          const [existingSlm] = await connection.execute(
            `SELECT id FROM slms WHERE slm_emp_id = ? LIMIT 1`,
            [slmId]
          );

          if (existingSlm.length > 0) {
            // Update existing SLM
            await connection.execute(
              `UPDATE slms 
               SET name = COALESCE(?, name),
                   password = ?,
                   hq = COALESCE(?, hq),
                   region = COALESCE(?, region),
                   zone = COALESCE(?, zone),
                   team_name = ?,
                   business_unit = COALESCE(?, business_unit),
                   tlm_id = COALESCE(?, tlm_id),
                   updated_at = CURRENT_TIMESTAMP
               WHERE slm_emp_id = ?`,
              [slmName, slmPassword, slmHQ, slmRegion, slmZone, teamName, slmBusinessUnit, tlmIdForSlm, slmId]
            );
            slmIdForFlm = existingSlm[0].id;
            console.log(`✅ SLM Updated: ${slmId}`);
          } else {
            // Insert new SLM
            const newSlmId = uuidv4();
            await connection.execute(
              `INSERT INTO slms (id, slm_emp_id, name, password, hq, region, zone, team_name, business_unit, tlm_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [newSlmId, slmId, slmName, slmPassword, slmHQ, slmRegion, slmZone, teamName, slmBusinessUnit, tlmIdForSlm]
            );
            slmIdForFlm = newSlmId;
            successCount.slm++;
            console.log(`✅ SLM Created: ${slmId}`);
          }
        }

        // Process FLM
        const flmId = row.FLMID?.toString().trim();
        let flmIdForMr = null; // Store FLM ID for linking MR later

        if (flmId) {
          const flmName = row.FLMNAME?.toString().trim() || null;
          const flmPassword = row.FLMPASSWORD?.toString().trim() || flmId;
          const flmHQ = row.FLMHQ?.toString().trim() || null;
          const flmRegion = row.FLMREGION?.toString().trim() || null;
          const flmZone = row.FLMZONE?.toString().trim() || null;
          const flmBusinessUnit = row.FLMBUSINESSUNIT?.toString().trim() || null;

          // Check if FLM exists
          const [existingFlm] = await connection.execute(
            `SELECT id FROM flms WHERE flm_emp_id = ? LIMIT 1`,
            [flmId]
          );

          if (existingFlm.length > 0) {
            // Update existing FLM
            await connection.execute(
              `UPDATE flms 
               SET name = COALESCE(?, name),
                   password = ?,
                   hq = COALESCE(?, hq),
                   region = COALESCE(?, region),
                   zone = COALESCE(?, zone),
                   team_name = ?,
                   business_unit = COALESCE(?, business_unit),
                   slm_id = COALESCE(?, slm_id),
                   updated_at = CURRENT_TIMESTAMP
               WHERE flm_emp_id = ?`,
              [flmName, flmPassword, flmHQ, flmRegion, flmZone, teamName, flmBusinessUnit, slmIdForFlm, flmId]
            );
            flmIdForMr = existingFlm[0].id;
            console.log(`✅ FLM Updated: ${flmId}`);
          } else {
            // Insert new FLM
            const newFlmId = uuidv4();
            await connection.execute(
              `INSERT INTO flms (id, flm_emp_id, name, password, hq, region, zone, team_name, slm_id, business_unit)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [newFlmId, flmId, flmName, flmPassword, flmHQ, flmRegion, flmZone, teamName, slmIdForFlm, flmBusinessUnit]
            );
            flmIdForMr = newFlmId;
            successCount.flm++;
            console.log(`✅ FLM Created: ${flmId}`);
          }
        }

        // Process MR
        const mrId = row.MRID?.toString().trim();
        if (mrId) {
          const mrName = row.MRNAME?.toString().trim() || null;
          const mrEmail = row.MREMAIL?.toString().trim() || null;
          const mrPassword = row.MRPASSWORD?.toString().trim() || mrId;
          const mrHQ = row.MRHQ?.toString().trim() || null;
          const mrRegion = row.MRREGION?.toString().trim() || null;
          const mrZone = row.MRZONE?.toString().trim() || null;
          const mrBusinessUnit = row.MRBUSSINESSUNIT?.toString().trim() || null;
          const mrDOJ = row.MRDOJ ? row.MRDOJ.toString().trim() : null;

          // Check if MR exists
          const [existingMr] = await connection.execute(
            `SELECT id FROM mrs WHERE mr_emp_id = ? LIMIT 1`,
            [mrId]
          );

          if (existingMr.length > 0) {
            // Update existing MR
            await connection.execute(
              `UPDATE mrs 
               SET name = COALESCE(?, name),
                   password = ?,
                   email = COALESCE(?, email),
                   hq = COALESCE(?, hq),
                   region = COALESCE(?, region),
                   zone = COALESCE(?, zone),
                   business_unit = COALESCE(?, business_unit),
                   team_name = ?,
                   doj = COALESCE(?, doj),
                   flm_id = COALESCE(?, flm_id),
                   updated_at = CURRENT_TIMESTAMP
               WHERE mr_emp_id = ?`,
              [
                mrName,
                mrPassword,
                mrEmail,
                mrHQ,
                mrRegion,
                mrZone,
                mrBusinessUnit,
                teamName,
                mrDOJ,
                flmIdForMr,
                mrId,
              ]
            );
            console.log(`✅ MR Updated: ${mrId}`);
          } else {
            // Insert new MR
            const newMrId = uuidv4();
            await connection.execute(
              `INSERT INTO mrs (id, mr_emp_id, name, password, email, hq, region, zone, business_unit, team_name, doj, flm_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                newMrId,
                mrId,
                mrName,
                mrPassword,
                mrEmail,
                mrHQ,
                mrRegion,
                mrZone,
                mrBusinessUnit,
                teamName,
                mrDOJ,
                flmIdForMr,
              ]
            );
            successCount.mr++;
            console.log(`✅ MR Created: ${mrId}`);
          }
        }
      } catch (rowError) {
        console.error(`❌ Row ${rowNumber} Error:`, rowError.message);
        errorMessages.push(`Row ${rowNumber}: ${rowError.message}`);
      }
    }

    await connection.commit();

    console.log(
      `📊 Final Summary - TLM: ${successCount.tlm}, SLM: ${successCount.slm}, FLM: ${successCount.flm}, MR: ${successCount.mr}`
    );

    return res.status(200).json({
      message: "Data uploaded successfully",
      success: true,
      summary: successCount,
      errors: errorMessages.length > 0 ? errorMessages : null,
    });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error("❌ Upload Error:", error);
    return res.status(500).json({
      error: error.message,
      success: false,
    });
  } finally {
    if (connection) connection.release();
  }
};


const createBrand = async (req, res) => {
  let connection;
  try {
    const { brand_name, points } = req.body;

    // 🔎 Basic validation
    if (!brand_name || !points) {
      return res.status(400).json({
        success: false,
        message: "brand_name and points are required",
      });
    }

    if (isNaN(points)) {
      return res.status(400).json({
        success: false,
        message: "points must be a number",
      });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    const modifiedDate = new Date()
      .toLocaleDateString("en-GB")
      .replace(/\//g, "-");

    // ✅ Insert or Update if brand already exists
    await connection.execute(
      `INSERT INTO brands (brand_name, points, modified_date)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
       points = VALUES(points),
       modified_date = VALUES(modified_date)`,
      [brand_name.trim(), points.toString(), modifiedDate]
    );

    return res.status(200).json({
      success: true,
      message: "Brand added successfully",
    });

  } catch (error) {
    console.error("Create Brand Error:", error);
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
 * Get MR ids under a TLM/SLM/FLM by id (uuid). Returns { mrIds, userRole, userTeam } or null.
 */
async function getUserHierarchyMrIds(connection, userId) {
  const [tlms] = await connection.execute(
    `SELECT id, team_name FROM tlms WHERE id = ? LIMIT 1`,
    [userId]
  );
  if (tlms.length > 0) {
    const [mrRows] = await connection.execute(
      `SELECT m.id FROM mrs m
       INNER JOIN flms f ON m.flm_id = f.id
       INNER JOIN slms s ON f.slm_id = s.id
       WHERE s.tlm_id = ?`,
      [userId]
    );
    return { mrIds: mrRows.map((r) => r.id), userRole: "TLM", userTeam: tlms[0].team_name || "" };
  }
  const [slms] = await connection.execute(
    `SELECT id, team_name FROM slms WHERE id = ? LIMIT 1`,
    [userId]
  );
  if (slms.length > 0) {
    const [mrRows] = await connection.execute(
      `SELECT m.id FROM mrs m INNER JOIN flms f ON m.flm_id = f.id WHERE f.slm_id = ?`,
      [userId]
    );
    return { mrIds: mrRows.map((r) => r.id), userRole: "SLM", userTeam: slms[0].team_name || "" };
  }
  const [flms] = await connection.execute(
    `SELECT id, team_name FROM flms WHERE id = ? LIMIT 1`,
    [userId]
  );
  if (flms.length > 0) {
    const [mrRows] = await connection.execute(
      `SELECT id FROM mrs WHERE flm_id = ?`,
      [userId]
    );
    return { mrIds: mrRows.map((r) => r.id), userRole: "FLM", userTeam: flms[0].team_name || "" };
  }
  return null;
}

/**
 * Convert Excel serial date to DD-MM-YYYY string format
 */
const excelSerialToDate = (serial) => {
  if (!serial && serial !== 0) return null;
  // Excel's base date (1-Jan-1900), correcting for leap year bug
  const excelEpoch = new Date(1899, 11, 30); // 30-Dec-1899
  // Convert serial number to date
  const date = new Date(excelEpoch.getTime() + serial * 86400000);
  // Format as DD-MM-YYYY
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}-${month}-${year}`;
};

/**
 * Get creator info and MR player ids by emp id (playerAId / playerBId). Returns { creatorRole, creatorId, teamName, players, notifyUserIds } or null.
 */
async function getCreatorByEmpId(connection, empId) {
  const [tlms] = await connection.execute(
    `SELECT id, team_name FROM tlms WHERE tlm_emp_id = ? LIMIT 1`,
    [empId]
  );
  if (tlms.length > 0) {
    const tlmId = tlms[0].id;
    const [mrRows] = await connection.execute(
      `SELECT m.id FROM mrs m
       INNER JOIN flms f ON m.flm_id = f.id
       INNER JOIN slms s ON f.slm_id = s.id
       WHERE s.tlm_id = ?`,
      [tlmId]
    );
    const [notify] = await connection.execute(
      `SELECT id FROM tlms WHERE tlm_emp_id != ?`,
      [empId]
    );
    return {
      creatorRole: "TLM",
      creatorId: tlmId,
      teamName: tlms[0].team_name || "",
      players: mrRows.map((r) => r.id),
      notifyUserIds: notify.map((r) => r.id),
    };
  }
  const [slms] = await connection.execute(
    `SELECT id, team_name FROM slms WHERE slm_emp_id = ? LIMIT 1`,
    [empId]
  );
  if (slms.length > 0) {
    const slmId = slms[0].id;
    const [mrRows] = await connection.execute(
      `SELECT m.id FROM mrs m INNER JOIN flms f ON m.flm_id = f.id WHERE f.slm_id = ?`,
      [slmId]
    );
    const [notify] = await connection.execute(
      `SELECT id FROM slms WHERE slm_emp_id != ?`,
      [empId]
    );
    return {
      creatorRole: "SLM",
      creatorId: slmId,
      teamName: slms[0].team_name || "",
      players: mrRows.map((r) => r.id),
      notifyUserIds: notify.map((r) => r.id),
    };
  }
  const [flms] = await connection.execute(
    `SELECT id, team_name FROM flms WHERE flm_emp_id = ? LIMIT 1`,
    [empId]
  );
  if (flms.length > 0) {
    const flmId = flms[0].id;
    const [mrRows] = await connection.execute(
      `SELECT id FROM mrs WHERE flm_id = ?`,
      [flmId]
    );
    const [notify] = await connection.execute(
      `SELECT id FROM flms WHERE flm_emp_id != ?`,
      [empId]
    );
    return {
      creatorRole: "FLM",
      creatorId: flmId,
      teamName: flms[0].team_name || "",
      players: mrRows.map((r) => r.id),
      notifyUserIds: notify.map((r) => r.id),
    };
  }
  return null;
}

/**
 * Single place for match creation from a room (matches, match_players, mrs updates, mr_last_match_records).
 * Call after room_managers insert. Used by joinTournaMent and joinChallengeRoom.
 * @param {object} joiningManager - { managerId, role, teamName, playerIds }
 */
async function createMatchFromRoom(connection, room, roomPlayersA, joiningManager, io) {
  const matchId = uuidv4();
  const startDate = room.challenge_date || "";
  const endDate = room.challenge_end_date || "";
  const creatorId = room.creator_id || "";
  const opponentTeam = room.team_name || "";
  const userTeam = joiningManager.teamName || "";
  const playerBarray = joiningManager.playerIds || [];

  console.log({
    matchId,
    creatorId: room.creator_id,
    creatorRole: room.creator_role,
    teamA: room.team_name,
    teamB: joiningManager.teamName,
    startDate: room.challenge_date,
    endDate: room.challenge_end_date,
    roomId: room.id,
  });

  await connection.execute(
    `INSERT INTO matches (id, creator_id, creator_role, team_a, team_b, start_date, end_date, room_id, is_tournament)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [matchId, creatorId, room.creator_role || joiningManager.role, opponentTeam, userTeam, startDate, endDate, room.room_id]
  );

  for (const pid of roomPlayersA) {
    await connection.execute(
      `INSERT INTO match_players (id, match_id, player_id, role, player_type, team_side) VALUES (?, ?, ?, 'MR', 'ROOM_PLAYER_A', 'A')`,
      [uuidv4(), matchId, pid]
    );
  }
  for (const pid of playerBarray) {
    await connection.execute(
      `INSERT INTO match_players (id, match_id, player_id, role, player_type, team_side) VALUES (?, ?, ?, 'MR', 'ROOM_PLAYER_B', 'B')`,
      [uuidv4(), matchId, pid]
    );
  }

  const allRoomPlayers = [...roomPlayersA, ...playerBarray];
  for (const playerId of allRoomPlayers) {
    await connection.execute(
      `UPDATE mrs SET is_match_on = 1, current_match_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [matchId, playerId]
    );
    await connection.execute(
      `INSERT INTO mr_last_match_records (id, mr_id, match_id) VALUES (?, ?, ?)`,
      [uuidv4(), playerId, matchId]
    );
  }
  for (const playerId of playerBarray) {
    await connection.execute(
      `UPDATE mrs SET team_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [userTeam, playerId]
    );
  }

  if (io) {
    const matchData = {
      id: matchId,
      creatorId,
      creatorRole: joiningManager.role,
      teamA: opponentTeam,
      teamB: userTeam,
      startDate,
      endDate,
      roomId: room.room_id,
      roomPlayers: allRoomPlayers,
      roomPlayersA,
      roomPlayersB: playerBarray,
      membersAccepted: [joiningManager.managerId],
      isTournament: true,
    };
    io.emit("Match_Updated", matchData);
    io.emit("Join_Status_Updated", roomPlayersA);
    io.emit("Join_Status_Updated", playerBarray);
  }
}

/**
 * Internal: auto-join a user (by emp id) to a room and create match. Used by scheduleChallengeRoom and handleScheduleMatchesAdmin.
 */
async function joinTournaMent(connection, roomId, playerBEmpId, io) {
  const [roomRows] = await connection.execute(
    `SELECT id, room_id, creator_id, creator_role, team_name, challenge_date, challenge_end_date
     FROM rooms WHERE room_id = ? AND status = 1 LIMIT 1`,
    [roomId]
  );
  if (roomRows.length === 0) return;
  const room = roomRows[0];
  const roomPk = room.id;

  const creator = await getCreatorByEmpId(connection, playerBEmpId);
  if (!creator || creator.creatorRole !== (room.creator_role || "").toUpperCase()) {
    throw new Error("PlayerB role mismatch or not found");
  }

  const [accepted] = await connection.execute(
    `SELECT id FROM room_managers WHERE room_id = ? AND manager_id = ? AND manager_type = 'ACCEPTED' LIMIT 1`,
    [roomPk, creator.creatorId]
  );
  if (accepted.length > 0) return;

  const [roomPlayerRows] = await connection.execute(
    `SELECT player_id FROM room_players WHERE room_id = ? AND player_type = 'PLAYER'`,
    [roomPk]
  );
  const roomPlayersA = roomPlayerRows.map((r) => r.player_id);

  await connection.execute(
    `INSERT INTO room_managers (id, room_id, manager_id, manager_type, role)
     VALUES (?, ?, ?, 'ACCEPTED', ?)`,
    [uuidv4(), roomPk, creator.creatorId, creator.creatorRole]
  );

  // Mirror Mongo behavior: once accepted, remove from allowed members list (stored in room_players).
  await connection.execute(
    `DELETE FROM room_players WHERE room_id = ? AND player_id = ? AND player_type = 'ALLOWED_MEMBER'`,
    [roomPk, creator.creatorId]
  );

  // Add Team B players to room_players so room has both team_a and team_b
  for (const playerId of creator.players) {
    await connection.execute(
      `INSERT IGNORE INTO room_players (id, room_id, player_id, role, player_type) VALUES (?, ?, ?, 'MR', 'PLAYER')`,
      [uuidv4(), roomPk, playerId]
    );
  }

  await createMatchFromRoom(connection, room, roomPlayersA, {
    managerId: creator.creatorId,
    role: creator.creatorRole,
    teamName: creator.teamName,
    playerIds: creator.players,
  }, io);
}

/**
 * Schedule matches from Excel - SQL version (logic and response same as Mongo)
 * POST /api/scheduleMatchesAdmin/:id
 * Body: Excel file with columns: playerAId, playerBId, challengeStartDate, challengeEndDate
 */
const handleScheduleMatchesAdmin = async (req, res) => {
  let connection;
  try {
    const AdminId = req.params.id;
    const pool = getPool();
    connection = await pool.getConnection();

    const [adminRows] = await connection.execute(
      `SELECT id FROM admins WHERE id = ? LIMIT 1`,
      [AdminId]
    );
    if (adminRows.length === 0) {
      return res.status(400).json({
        msg: "Admin Not Found",
      });
    }

    if (!req.file || !req.file.path) {
      return res.status(400).json({
        error: "Excel sheet missing",
      });
    }

    const workbook = xlsx.readFile(req.file.path);
    const sheetName = workbook.SheetNames[0];
    const sheetData = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

    if (!sheetData || sheetData.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Data Missing",
      });
    }

    const errorMessages = [];
    const successfulMatches = [];
    const io = getIo();

    const [matchDurationRows] = await connection.execute(
      `SELECT set_match_duration_before FROM match_schedules LIMIT 1`
    );
    if (!matchDurationRows.length || matchDurationRows[0].set_match_duration_before == null) {
      connection.release();
      return res.status(400).json({
        success: false,
        error: "SetMatchDurationBefore value is missing in match_schedules",
      });
    }
    const setMatchDurationBefore = parseInt(matchDurationRows[0].set_match_duration_before, 10) || 0;

    for (let i = 0; i < sheetData.length; i++) {
      const row = sheetData[i];
      const rowNumber = i + 2;
      let rowConnection;

      try {
        console.log(`Processing Row ${rowNumber}:`, row);

        const requiredFields = ["playerAId", "playerBId", "challengeStartDate", "challengeEndDate"];
        const missingFields = requiredFields.filter(
          (field) => !row[field] || String(row[field]).trim() === ""
        );

        if (missingFields.length > 0) {
          errorMessages.push(`Row ${rowNumber}: Missing fields - ${missingFields.join(", ")}`);
          continue;
        }

        const datePattern = /^\d{2}-\d{2}-\d{4}$/;
        let challengeStartDate = excelSerialToDate(row.challengeStartDate);
        let challengeEndDate = excelSerialToDate(row.challengeEndDate);

        // If dates are already strings, use them directly
        if (typeof row.challengeStartDate === "string") {
          challengeStartDate = row.challengeStartDate.trim();
        }
        if (typeof row.challengeEndDate === "string") {
          challengeEndDate = row.challengeEndDate.trim();
        }

        if (!datePattern.test(challengeStartDate || "")) {
          errorMessages.push(`Row ${rowNumber}: Invalid challengeStartDate format`);
          continue;
        }

        if (!datePattern.test(challengeEndDate || "")) {
          errorMessages.push(`Row ${rowNumber}: Invalid challengeEndDate format`);
          continue;
        }

        const today = new Date();
        const minChallengeDate = new Date(
          today.getFullYear(),
          today.getMonth(),
          today.getDate() + setMatchDurationBefore
        );

        const [day, month, year] = challengeStartDate.split("-").map(Number);
        const challengeDateObj = new Date(year, month - 1, day);

        if (challengeDateObj < minChallengeDate) {
          errorMessages.push(
            `Row ${rowNumber}: Challenge start date should be at least ${setMatchDurationBefore} day(s) from today`
          );
          continue;
        }

        const [day1, month1, year1] = challengeEndDate.split("-").map(Number);
        const challengeDateObj1 = new Date(year1, month1 - 1, day1);

        if (challengeDateObj1 <= challengeDateObj) {
          errorMessages.push(`Row ${rowNumber}: Challenge end date must be after start date`);
          continue;
        }

        rowConnection = await pool.getConnection();
        await rowConnection.beginTransaction();

        const creator = await getCreatorByEmpId(rowConnection, row.playerAId);
        if (!creator) {
          await rowConnection.rollback();
          errorMessages.push(`Row ${rowNumber}: PlayerA not found (${row.playerAId})`);
          continue;
        }

        const { creatorRole, creatorId, teamName, players, notifyUserIds } = creator;
        console.log(`✅ Row ${rowNumber}: Found ${players.length} players for team ${teamName}`);

        for (const playerId of players) {
          await rowConnection.execute(
            `UPDATE mrs SET team_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [teamName, playerId]
          );
        }

        const roomId = uuidv4();
        const roomPk = uuidv4();

        await rowConnection.execute(
          `INSERT INTO rooms (id, room_id, creator_role, team_name, creator_id, challenge_date, challenge_end_date, max_accepts, is_tournament, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, '1', 1, 1)`,
          [roomPk, roomId, creatorRole, teamName, creatorId, challengeStartDate, challengeEndDate]
        );

        for (const playerId of players) {
          await rowConnection.execute(
            `INSERT INTO room_players (id, room_id, player_id, role, player_type) VALUES (?, ?, ?, 'MR', 'PLAYER')`,
            [uuidv4(), roomPk, playerId]
          );
        }
        // Determine role for managers based on creator role
        const managerRole = creator.creatorRole; // TLM, SLM, or FLM
        for (const managerId of notifyUserIds) {
          await rowConnection.execute(
            `INSERT INTO room_players (id, room_id, player_id, role, player_type) VALUES (?, ?, ?, ?, 'ALLOWED_MEMBER')`,
            [uuidv4(), roomPk, managerId, managerRole]
          );
        }

        // Run joinTournaMent in the same transaction so failure rolls back everything (room + players)
        await joinTournaMent(rowConnection, roomId, row.playerBId, io);

        await rowConnection.commit();
        console.log(`✅ PlayerB ${row.playerBId} joined room ${roomId}`);

        if (io) {
          const roomData = {
            id: roomPk,
            roomId,
            creatorRole,
            teamName,
            creatorId,
            challengeDate: challengeStartDate,
            challengeEndDate,
            maxAccepts: "1",
            allowedMembers: notifyUserIds,
            players,
            membersAccepted: [],
            isTournament: true,
          };
          io.emit("roomDetail_Updated", roomData);
          io.to(roomId).emit("roomCreated", {
            roomId,
            creatorRole,
            teamName,
            creatorId,
            challengeDate: challengeStartDate,
            maxAccepts: "1",
          });
        }

        successfulMatches.push({
          row: rowNumber,
          roomId: roomId,
          teamA: teamName,
          players: players.length,
        });

      } catch (rowError) {
        if (rowConnection) await rowConnection.rollback();
        console.error(`❌ Error processing row ${rowNumber}:`, rowError);
        errorMessages.push(`Row ${rowNumber}: ${rowError.message}`);
      } finally {
        if (rowConnection) rowConnection.release();
      }
    }

    if (errorMessages.length > 0 && successfulMatches.length === 0) {
      return res.status(400).json({
        success: false,
        errorType: "validation",
        error: errorMessages,
      });
    }

    return res.status(200).json({
      success: true,
      message: `Successfully created ${successfulMatches.length} tournament(s)`,
      successfulMatches: successfulMatches,
      errors: errorMessages.length > 0 ? errorMessages : undefined,
    });

  } catch (error) {
    console.error("❌ Fatal Error:", error);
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
 * Join challenge room - SQL version (logic and response same as Mongo)
 * POST /api/joinChallengeRoom/:id
 * Body: { roomId }
 */
const joinChallengeRoom = async (req, res) => {
  const id = req.params.id;
  const { roomId } = req.body;
  const io = getIo();

  let connection;
  try {
    if (!roomId) {
      return res.status(400).json({ message: "roomId is required." });
    }

    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [roomRows] = await connection.execute(
      `SELECT id, room_id, creator_id, creator_role, team_name, challenge_date, challenge_end_date
       FROM rooms WHERE room_id = ? AND status = 1 LIMIT 1`,
      [roomId]
    );
    if (roomRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ message: "Room not found." });
    }
    const room = roomRows[0];
    const roomPk = room.id;

    if (room.creator_id === id) {
      await connection.rollback();
      return res.status(403).json({
        message: "You are the creator of the room; you can't join as a member.",
      });
    }

    const creatorRoleNorm = (room.creator_role || "").toUpperCase();
    const hierarchy = await getUserHierarchyMrIds(connection, id);
    if (!hierarchy || hierarchy.userRole !== creatorRoleNorm) {
      await connection.rollback();
      return res.status(403).json({
        message: `Only ${room.creator_role}s can join this room.`,
      });
    }

    const [accepted] = await connection.execute(
      `SELECT id FROM room_managers WHERE room_id = ? AND manager_id = ? AND manager_type = 'ACCEPTED' LIMIT 1`,
      [roomPk, id]
    );
    if (accepted.length > 0) {
      await connection.rollback();
      return res.status(403).json({ message: "User has already joined the room." });
    }

    const [roomPlayerRows] = await connection.execute(
      `SELECT player_id FROM room_players WHERE room_id = ? AND player_type = 'PLAYER'`,
      [roomPk]
    );
    const roomPlayersA = roomPlayerRows.map((r) => r.player_id);
    const playerBarray = hierarchy.mrIds;
    const userTeam = hierarchy.userTeam;
    const opponentTeam = room.team_name || "";
    const creatorId = room.creator_id || "";

    await connection.execute(
      `INSERT INTO room_managers (id, room_id, manager_id, manager_type, role)
       VALUES (?, ?, ?, 'ACCEPTED', ?)`,
      [uuidv4(), roomPk, id, hierarchy.userRole]
    );
    await connection.execute(
      `DELETE FROM room_players WHERE room_id = ? AND player_id = ? AND player_type = 'ALLOWED_MEMBER'`,
      [roomPk, id]
    );

    // Add Team B players to room_players so room has both team_a and team_b
    for (const playerId of playerBarray) {
      await connection.execute(
        `INSERT IGNORE INTO room_players (id, room_id, player_id, role, player_type) VALUES (?, ?, ?, 'MR', 'PLAYER')`,
        [uuidv4(), roomPk, playerId]
      );
    }

    await createMatchFromRoom(connection, room, roomPlayersA, {
      managerId: id,
      role: hierarchy.userRole,
      teamName: userTeam,
      playerIds: playerBarray,
    }, io);

    await connection.commit();

    if (io) {
      io.to(id).emit("joinChallenge", { roomId });
    }

    return res.status(200).json({ message: "Successfully joined the room.", roomId });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error(error);
    return res.status(500).json({ message: "Internal server error." });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * Schedule challenge room - SQL version (logic and response same as Mongo)
 * POST /api/scheduleChallenge/:id
 * Body: { challengeDate, maxAccepts, playerAId, playerBId }
 */
const scheduleChallengeRoom = async (req, res) => {
  const id = req.params.id;
  const { challengeDate, maxAccepts, playerAId, playerBId } = req.body;
  const io = getIo();
  const rooms = getRooms();

  let connection;
  try {
    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [adminRows] = await connection.execute(
      `SELECT id FROM admins WHERE id = ? LIMIT 1`,
      [id]
    );
    if (adminRows.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Admin Not Found" });
    }

    const datePattern = /^\d{2}-\d{2}-\d{4}$/;
    if (!datePattern.test(challengeDate || "")) {
      await connection.rollback();
      return res.status(400).json({ message: "Invalid date format. Use DD-MM-YYYY." });
    }

    const [matchDurationRows] = await connection.execute(
      `SELECT set_match_duration_before FROM match_schedules LIMIT 1`
    );
    if (
      !matchDurationRows.length ||
      matchDurationRows[0].set_match_duration_before == null
    ) {
      await connection.rollback();
      return res.status(500).json({
        message: "SetMatchDurationBefore value is missing in MatchDuration data.",
      });
    }
    const setMatchDurationBefore = parseInt(matchDurationRows[0].set_match_duration_before, 10) || 0;

    const today = new Date();
    const minChallengeDate = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() + setMatchDurationBefore
    );
    const [day, month, year] = (challengeDate || "").split("-").map(Number);
    const challengeDateObj = new Date(year, month - 1, day);

    if (challengeDateObj < minChallengeDate) {
      await connection.rollback();
      return res.status(404).json({
        success: false,
        message: `Challenge date should be at least ${setMatchDurationBefore} day(s) greater than today.`,
      });
    }

    const creator = await getCreatorByEmpId(connection, playerAId);
    if (!creator) {
      await connection.rollback();
      return res.status(403).json({
        message: "Only TLM, SLM, or FLM can create a challenge.",
      });
    }

    const roomId = uuidv4();
    const { creatorRole, creatorId, teamName, players, notifyUserIds } = creator;

    for (const playerId of players) {
      await connection.execute(
        `UPDATE mrs SET team_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [teamName, playerId]
      );
    }

    const roomPk = uuidv4();
    await connection.execute(
      `INSERT INTO rooms (id, room_id, creator_role, team_name, creator_id, challenge_date, max_accepts, is_tournament, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)`,
      [roomPk, roomId, creatorRole, teamName, creatorId, challengeDate, maxAccepts || ""]
    );

    for (const playerId of players) {
      await connection.execute(
        `INSERT INTO room_players (id, room_id, player_id, role, player_type) VALUES (?, ?, ?, 'MR', 'PLAYER')`,
        [uuidv4(), roomPk, playerId]
      );
    }
    // Determine role for managers based on creator role
    const managerRoleForRoom = creatorRole; // TLM, SLM, or FLM
    for (const managerId of notifyUserIds) {
      await connection.execute(
        `INSERT INTO room_players (id, room_id, player_id, role, player_type) VALUES (?, ?, ?, ?, 'ALLOWED_MEMBER')`,
        [uuidv4(), roomPk, managerId, managerRoleForRoom]
      );
    }

    await connection.commit();

    if (io) {
      // Emit challengeRequest to each notify user
      notifyUserIds.forEach((managerId) => {
        io.to(managerId).emit("challengeRequest", {
          roomId,
          creatorRole,
          teamName,
          creatorId: managerId,
          message: `${creatorRole} has created a new challenge.`,
          challengeDate,
          membersAccepted: [],
          maxAccepts,
        });
      });

      const data = {
        id: roomPk,
        roomId,
        creatorRole,
        teamName,
        creatorId,
        challengeDate,
        maxAccepts,
        allowedMembers: notifyUserIds,
        players,
        membersAccepted: [],
      };
      io.emit("roomDetail_Updated", data);
      io.to(roomId).emit("roomCreated", {
        roomId,
        creatorRole,
        teamName,
        creatorId,
        challengeDate,
        maxAccepts,
      });
    }

    if (rooms && typeof rooms === "object") {
      rooms[roomId] = {
        creatorRole,
        creatorId,
        teamName,
        allowedMembers: notifyUserIds,
        players,
        membersAccepted: [],
        challengeDate,
        maxAccepts,
      };
    }

    let conn;
    try {
      conn = await getPool().getConnection();
      await conn.beginTransaction();
      await joinTournaMent(conn, roomId, playerBId, io);
      await conn.commit();
    } catch (err) {
      if (conn) await conn.rollback();
      throw err;
    } finally {
      if (conn) conn.release();
    }

    return res.status(200).json({ message: "Tournament Schedule Success.", roomId });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error(error);
    return res.status(500).json({ message: "Internal server error." });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * Map mr_uploads row to Mongo-style upload object (same response structure)
 */
function toDDMMYYYYFromDateLike(val) {
  if (!val) return "";
  // If it's already a DD-MM-YYYY string, keep it
  if (typeof val === "string" && /^\d{2}-\d{2}-\d{4}$/.test(val)) return val;
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return "";
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = String(d.getFullYear());
  return `${day}-${month}-${year}`;
}

function toISODateYYYYMMDD(val) {
  if (!val) return "";
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function mapUploadRow(row) {
  const dateOfUpload = formatToDDMMYYYY(row.date_of_upload);
  const dateOfCreation = row.created_at
    ? toDDMMYYYYFromDateLike(row.created_at)
    : dateOfUpload;

  return {
    _id: row.id,
    DrName: row.doctor_name || "",
    Specility: row.speciality || "-",
    MOBNO: row.mobile_number || "",
    ScCode: row.sc_code,
    BrandName: row.brand_name,
    Points: row.points != null ? String(row.points) : "0",
    NoRxns: row.no_rxns != null ? String(row.no_rxns) : "",
    RxnDuration: row.rxn_duration != null ? String(row.rxn_duration) : "",
    PrescriptionImage: row.prescription_image,
    DateOfUpload: dateOfUpload,
    DateOfCreation: dateOfCreation,
    TimeOfUpload: row.time_of_upload || "",
    isTournament: Boolean(row.is_tournament),
    Status: row.status,
    Reason: row.reason,
    Attempt: row.attempt != null ? row.attempt : 0,
    ModifiedDate: row.modified_date ? formatToDDMMYYYY(row.modified_date) : null,
  };
}

/**
 * Map mr_score_each_match + match row to Mongo-style match object (for enrichment)
 */
function mapMatchRow(row) {
  return {
    _id: row.id,
    Score: row.score,
    TotalFours: row.total_fours,
    TotalSixes: row.total_sixes,
    MatchDate: row.match_date,
    matchStartDate: row.match_start_date,
    matchEndDate: row.match_end_date,
    OpponentName: row.opponent_name || "",
    TimeOfUpload: row.time_of_upload || "",
    DateOfCreation: toISODateYYYYMMDD(row.created_at),
    isTournament: Boolean(row.is_tournament),
    matchId: row.match_id,
    teamA: row.team_a,
    teamB: row.team_b,
    startDate: row.start_date,
    endDate: row.end_date,
    roomId: row.room_id,
  };
}

/**
 * Map mr_score_each_match row to MrScoreEachMatch item (same response structure)
 */
function mapMrScoreRow(row) {
  return {
    _id: row.id,
    Score: row.score,
    TotalFours: row.total_fours,
    TotalSixes: row.total_sixes,
    MatchDate: row.match_date,
    matchStartDate: row.match_start_date,
    matchEndDate: row.match_end_date,
    OpponentName: row.opponent_name || "",
    TimeOfUpload: row.time_of_upload || "",
    DateOfCreation: toISODateYYYYMMDD(row.created_at),
    isTournament: Boolean(row.is_tournament),
  };
}

/**
 * Get upload data by user id - Optimized SQL version.
 * GET /api/getUploadData/:id
 * Response structure matches Mongo: array of MR objects with MRUploadedData (enriched with match by date), sorted by date/time desc.
 */
const handleGetUploadData = async (req, res) => {
  let connection;
  try {
    const id = req.params.id;
    if (!id) {
      return res.status(400).json({ success: false, message: "id is required" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    // ── 1) Resolve user type and MR ids (optimized: minimal queries) ──
    let type = null;
    let mrIds = [];

    const [mrByKey] = await connection.execute(
      `SELECT id FROM mrs WHERE id = ? OR mr_emp_id = ? LIMIT 1`,
      [id, id]
    );
    if (mrByKey.length > 0) {
      type = "MR";
      mrIds = [mrByKey[0].id];
    }

    if (!type) {
      const [adminRow] = await connection.execute(
        `SELECT id FROM admins WHERE id = ? LIMIT 1`,
        [id]
      );
      if (adminRow.length > 0) {
        type = "Admin";
        const [allMr] = await connection.execute(`SELECT id FROM mrs`);
        mrIds = allMr.map((r) => r.id);
      }
    }

    if (!type) {
      const hierarchy = await getUserHierarchyMrIds(connection, id);
      if (hierarchy) {
        type = hierarchy.userRole;
        mrIds = hierarchy.mrIds;
      }
    }

    if (!type) {
      return res.status(404).json({ success: false, message: "User not found" });
    }
    if (mrIds.length === 0) {
      return res.status(200).json([]);
    }

    const statusFilter =
      type === "MR"
        ? ["Rejected"]
        : type === "Admin"
          ? ["Pending", "Approved", "Rejected"]
          : ["Pending"];

    const placeholders = mrIds.map(() => "?").join(",");
    const statusPlaceholders = statusFilter.map(() => "?").join(",");

    // ── 2) Single batch: MRs, uploads, match data (no N+1) ──
    const [mrRows] = await connection.execute(
      `SELECT id, mr_emp_id, name, hq, region, zone, team_name 
       FROM mrs WHERE id IN (${placeholders})`,
      mrIds
    );

    const [uploadRows] = await connection.execute(
      `SELECT * FROM mr_uploads 
       WHERE mr_id IN (${placeholders}) AND status IN (${statusPlaceholders})
       ORDER BY date_of_upload DESC, time_of_upload DESC`,
      [...mrIds, ...statusFilter]
    );

    const [matchRows] = await connection.execute(
      `SELECT s.id, s.mr_id, s.match_id, s.score, s.total_fours, s.total_sixes,
              s.match_date, s.match_start_date, s.match_end_date, s.opponent_name,
              s.time_of_upload, s.is_tournament,
              m.team_a, m.team_b, m.start_date, m.end_date, m.room_id, m.is_tournament AS match_is_tournament
       FROM mr_score_each_match s
       LEFT JOIN matches m ON s.match_id = m.id
       WHERE s.mr_id IN (${placeholders})`,
      mrIds
    );

    connection.release();
    connection = null;

    // ── 3) Index match data by mr_id and date (normalize date to DD-MM-YYYY for lookup) ──
    const matchByMrDate = new Map();
    for (const row of matchRows) {
      const d = row.match_date;
      const normalizedDate = d
        ? /^\d{4}-\d{2}-\d{2}$/.test(d)
          ? d.split("-").reverse().join("-")
          : d
        : "";
      const key = `${row.mr_id}|${normalizedDate}`;
      if (!matchByMrDate.has(key)) matchByMrDate.set(key, []);
      matchByMrDate.get(key).push(mapMatchRow({ ...row, is_tournament: row.match_is_tournament ?? row.is_tournament }));
    }

    const uploadsByMr = new Map();
    for (const row of uploadRows) {
      if (!uploadsByMr.has(row.mr_id)) uploadsByMr.set(row.mr_id, []);
      uploadsByMr.get(row.mr_id).push(row);
    }

    const mrScoreByMr = new Map();
    for (const row of matchRows) {
      if (!mrScoreByMr.has(row.mr_id)) mrScoreByMr.set(row.mr_id, []);
      mrScoreByMr.get(row.mr_id).push(mapMrScoreRow(row));
    }

    // ── 4) Build enriched response (same structure as Mongo) ──
    const enrichedData = [];
    for (const mr of mrRows) {
      const uploads = uploadsByMr.get(mr.id) || [];
      const enrichedUploads = [];

      for (const uploadRow of uploads) {
        const uploadObj = mapUploadRow(uploadRow);
        const dateForLookup = formatToDDMMYYYY(uploadRow.date_of_upload);
        const matchKey = `${mr.id}|${dateForLookup}`;
        const matches = matchByMrDate.get(matchKey) || [];
        enrichedUploads.push({ ...uploadObj, matchData: matches });
      }

      if (enrichedUploads.length > 0) {
        enrichedUploads.sort((a, b) => {
          const parse = (d, t) => {
            if (!d || !t) return 0;
            const parts = d.split("-");
            const [h, m] = (t || "0:0").split(":");
            const day = parseInt(parts[0], 10);
            const month = parseInt(parts[1], 10) - 1;
            const year = parseInt(parts[2], 10);
            return new Date(year, month, day, parseInt(h, 10), parseInt(m, 10));
          };
          return parse(b.DateOfUpload, b.TimeOfUpload) - parse(a.DateOfUpload, a.TimeOfUpload);
        });

        enrichedData.push({
          _id: mr.id,
          MRID: mr.mr_emp_id,
          USERNAME: mr.name,
          HQ: mr.hq,
          REGION: mr.region,
          ZONE: mr.zone,
          TEAMNAME: mr.team_name,
          MRUploadedData: enrichedUploads,
          MrScoreEachMatch: mrScoreByMr.get(mr.id) || [],
        });
      }
    }

    return res.status(200).json(enrichedData);
  } catch (error) {
    console.error("❌ Error in handleGetUploadData:", error);
    if (connection) connection.release();
    return res.status(500).json({
      error: "Internal server error",
      err: error.message,
    });
  }
};


const handleGetMrNames = async (req, res) => {
  let connection;
  try {
    const pool = getPool();
    connection = await pool.getConnection();

    const [mrNames] = await connection.execute(
      `SELECT id, name FROM mrs`
    );

    if (!mrNames || mrNames.length === 0) {
      return res.status(404).json({
        success: false,
        message: "No MRs found",
      });
    }

    const mrNamesData = mrNames.map((r) => ({
      _id: r.id,
      USERNAME: r.name,
    }));

    // return res.status(200).json({
    //   success: true,
    //   data: mrNames,
    // });
    return res.status(200).json({
      success: true,
      data: mrNamesData,
    });
  } catch (error) {
    console.error("❌ Error in handleGetMrNames:", error);
    if (connection) connection.release();
    return res.status(500).json({
      error: "Internal server error",
      err: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

/**
 * GET /playerDetails/:mrName
 * Get one MR by name (USERNAME) with stats and tournament/ODI aggregates.
 * Response structure matches Mongoose exactly: MRID, USERNAME, PASSWORD, HQ, REGION, ZONE, BUSINESSUNIT, TEAMNAME,
 * TotalMatches, TotalScore, TotalSixes, TotalFours, BestScore, TournamentBestScore, OdiBestScore (strings),
 * isMatchOn, createdAt, updatedAt, __v, MatchId, plus computed TournamentScore, OdiScore, etc. (numbers).
 */
const handleGetPlayerDetails = async (req, res) => {
  let connection;
  try {
    const mrName = req.params.mrName;
    if (!mrName) {
      return res.status(400).json({ msg: "Mr Name Not Found" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    const [rows] = await connection.execute(
      `SELECT
        m.id, m.mr_emp_id, m.name, m.password, m.hq, m.region, m.zone,
        m.business_unit, m.team_name, m.is_match_on, m.current_match_id, m.created_at, m.updated_at,
        COALESCE(st.total_matches, 0) AS total_matches,
        COALESCE(st.total_score, 0) AS total_score,
        COALESCE(st.total_fours, 0) AS total_fours,
        COALESCE(st.total_sixes, 0) AS total_sixes,
        COALESCE(st.best_score, 0) AS best_score,
        COALESCE(st.tournament_best_score, 0) AS tournament_best_score,
        COALESCE(st.odi_best_score, 0) AS odi_best_score,
        COALESCE(SUM(CASE WHEN s.is_tournament = 1 THEN CAST(s.score AS SIGNED) ELSE 0 END), 0) AS TournamentScore,
        COALESCE(SUM(CASE WHEN s.is_tournament = 0 THEN CAST(s.score AS SIGNED) ELSE 0 END), 0) AS OdiScore,
        COALESCE(SUM(CASE WHEN s.is_tournament = 1 THEN 1 ELSE 0 END), 0) AS TotalTournamentMatch,
        COALESCE(SUM(CASE WHEN s.is_tournament = 0 THEN 1 ELSE 0 END), 0) AS TotalODIMatch,
        COALESCE(SUM(CASE WHEN s.is_tournament = 1 THEN CAST(s.total_fours AS SIGNED) ELSE 0 END), 0) AS TotalFoursTournament,
        COALESCE(SUM(CASE WHEN s.is_tournament = 1 THEN CAST(s.total_sixes AS SIGNED) ELSE 0 END), 0) AS TotalSixesTournament,
        COALESCE(SUM(CASE WHEN s.is_tournament = 0 THEN CAST(s.total_fours AS SIGNED) ELSE 0 END), 0) AS TotalFoursODI,
        COALESCE(SUM(CASE WHEN s.is_tournament = 0 THEN CAST(s.total_sixes AS SIGNED) ELSE 0 END), 0) AS TotalSixesODI
       FROM mrs m
       LEFT JOIN mr_stats st ON st.mr_id = m.id
       LEFT JOIN mr_score_each_match s ON s.mr_id = m.id
       WHERE m.name = ?
       GROUP BY m.id, m.mr_emp_id, m.name, m.password, m.hq, m.region, m.zone,
                m.business_unit, m.team_name, m.is_match_on, m.current_match_id, m.created_at, m.updated_at,
                st.total_matches, st.total_score, st.total_fours, st.total_sixes,
                st.best_score, st.tournament_best_score, st.odi_best_score`,
      [mrName]
    );

    connection.release();
    connection = null;

    if (!rows || rows.length === 0) {
      return res.status(400).json({ msg: "User Not Exist...!!!" });
    }

    const r = rows[0];
    const createdAt = r.created_at ? new Date(r.created_at).toISOString() : null;
    const updatedAt = r.updated_at ? new Date(r.updated_at).toISOString() : null;

    const data = [
      {
        _id: r.id,
        MRID: r.mr_emp_id || "",
        USERNAME: r.name || "",
        PASSWORD: r.password || "",
        HQ: r.hq || "",
        REGION: r.region || "",
        ZONE: r.zone || "",
        BUSINESSUNIT: r.business_unit || "",
        TEAMNAME: r.team_name || "",
        TotalMatches: String(r.total_matches != null ? r.total_matches : 0),
        TotalScore: String(r.total_score != null ? r.total_score : 0),
        TotalSixes: String(r.total_sixes != null ? r.total_sixes : 0),
        TotalFours: String(r.total_fours != null ? r.total_fours : 0),
        BestScore: String(r.best_score != null ? r.best_score : 0),
        TournamentBestScore: String(r.tournament_best_score != null ? r.tournament_best_score : 0),
        OdiBestScore: String(r.odi_best_score != null ? r.odi_best_score : 0),
        isMatchOn: Boolean(r.is_match_on),
        createdAt,
        updatedAt,
        __v: 0,
        MatchId: r.current_match_id || "",
        TournamentScore: Number(r.TournamentScore) || 0,
        OdiScore: Number(r.OdiScore) || 0,
        TotalTournamentMatch: Number(r.TotalTournamentMatch) || 0,
        TotalODIMatch: Number(r.TotalODIMatch) || 0,
        TotalFoursTournament: Number(r.TotalFoursTournament) || 0,
        TotalSixesTournament: Number(r.TotalSixesTournament) || 0,
        TotalFoursODI: Number(r.TotalFoursODI) || 0,
        TotalSixesODI: Number(r.TotalSixesODI) || 0,
      },
    ];

    return res.status(200).send({
      success: true,
      message: "Player Data Fetched Successfully",
      data,
    });
  } catch (error) {
    console.error("handleGetPlayerDetails error:", error);
    if (connection) connection.release();
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};


const GetAllRestrictedCompanyDetails = async (req, res) => {
  let connection;
  try {
    const companyName = req.params.companyName;
    const pool = getPool();
    connection = await pool.getConnection();

    const [companyRows] = await connection.execute(
      `SELECT id, company_name
       FROM company_restrict
       WHERE company_name = ?
       LIMIT 1`,
      [companyName]
    );

    if (!companyRows || companyRows.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Company Not Found",
      });
    }

    const company = companyRows[0];

  const [restrictRows] = await connection.execute(
  `SELECT field_name, is_allowed
   FROM company_user_restrict
   WHERE company_id = ?`,
  [company.id]
);

// ✅ FIXED: match Mongo structure exactly
const userRestrict = (restrictRows || []).map(r => ({
  [r.field_name]: String(Boolean(r.is_allowed))
}));
// console.log(userRestrict)


const formattedData = {
  _id: company.id, // optional (if you want Mongo parity)
  CompanyName: company.company_name,
  UserRestrict: userRestrict,
};

    return res.status(200).json({
      success: true,
      message: "Company Details Fetch Success",
      data: [formattedData], // keeping array like Mongo
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
      error: error.message,
    });
  } finally {
    if (connection) connection.release();
  }
};

// -------------------------
// Room expiry (SQL version)
// -------------------------

/** Today's date in IST as YYYY-MM-DD (Intl-based, reliable across environments). */
function getTodayISTString() {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date()); // 'YYYY-MM-DD'
}

/** Current date/time string in IST for logging only. */
function getNowISTLogString() {
  return new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

async function sendMatchAlertsSql(connection, mrEmpIds, notificationPayload) {
  try {
    if (!mrEmpIds || mrEmpIds.length === 0) return;

    const uniqueEmpIds = Array.from(new Set(mrEmpIds.map((x) => String(x)).filter(Boolean)));
    if (uniqueEmpIds.length === 0) return;

    const placeholders = uniqueEmpIds.map(() => "?").join(",");
    const [tokenRows] = await connection.execute(
      `SELECT DISTINCT t.token
       FROM mrs m
       INNER JOIN mr_device_tokens t ON t.mr_id = m.id
       WHERE m.mr_emp_id IN (${placeholders})`,
      uniqueEmpIds
    );

    const tokens = (tokenRows || []).map((r) => r.token).filter(Boolean);
    if (!tokens.length) return;

    const message = {
      tokens,
      notification: notificationPayload.notification,
      data: notificationPayload.data,
    };

    const response = await admin.messaging().sendEachForMulticast(message);
    console.log(`${response.successCount} messages were sent successfully`);
    console.log(`${response.failureCount} messages failed to send`);
    if (response.failureCount > 0) {
      console.error("Failed responses:", response.responses);
      // Auto-clean invalid tokens from DB
      for (let index = 0; index < response.responses.length; index++) {
        const r = response.responses[index];
        if (!r.success) {
          const errorCode = r.error?.code;
          if (
            errorCode === "messaging/registration-token-not-registered" ||
            errorCode === "messaging/invalid-registration-token"
          ) {
            const invalidToken = tokens[index];
            if (invalidToken) {
              try {
                await connection.execute(
                  `DELETE FROM mr_device_tokens WHERE token = ?`,
                  [invalidToken]
                );
                console.log("[scheduler] Removed invalid FCM token from mr_device_tokens");
              } catch (err) {
                console.error("Error removing invalid token:", err);
              }
            }
          }
        }
      }
    }
  } catch (error) {
    console.error("Error sending match alerts (SQL):", error);
  }
}

const expireRoom = async () => {
  let connection;
  try {
    const io = getIo();
    const todayISO = getTodayISTString();

    console.log("=== EXPIRE ROOM CHECK (SQL) ===");
    console.log("Current DateTime (IST):", getNowISTLogString());
    console.log("Today Date (IST):", todayISO);

    const pool = getPool();
    connection = await pool.getConnection();

    // Only pull what we need: active match ids for today's date (IST).
    // Dates are stored as 'DD-MM-YYYY' strings in SQL tables.
    const [activeMatchRows] = await connection.execute(
      `SELECT id
       FROM matches
       WHERE STR_TO_DATE(start_date, '%d-%m-%Y') <= ?
         AND DATE_ADD(STR_TO_DATE(end_date, '%d-%m-%Y'), INTERVAL 1 DAY) > ?`,
      [todayISO, todayISO]
    );
    const activeMatchIds = (activeMatchRows || []).map((r) => r.id);

    // Expired matches count (for logging parity)
    const [expiredMatchRows] = await connection.execute(
      `SELECT id
       FROM matches
       WHERE DATE_ADD(STR_TO_DATE(end_date, '%d-%m-%Y'), INTERVAL 1 DAY) <= ?`,
      [todayISO]
    );
    const expiredMatchIds = (expiredMatchRows || []).map((r) => r.id);

    console.log("\n=== Expired Matches:", expiredMatchIds.length);
    console.log("=== Active Matches:", activeMatchIds.length);

    // All MRs that are currently marked as match-on
    // We will flip is_match_on=0 for those NOT participating in any active match.
    let activePlayerIds = [];
    if (activeMatchIds.length > 0) {
      const placeholders = activeMatchIds.map(() => "?").join(",");
      const [activePlayerRows] = await connection.execute(
        `SELECT DISTINCT player_id
         FROM match_players
         WHERE match_id IN (${placeholders})
           AND role = 'MR'`,
        activeMatchIds
      );
      activePlayerIds = (activePlayerRows || []).map((r) => r.player_id);
    }

    let mrToTurnOff = [];
    if (activePlayerIds.length > 0) {
      const placeholders = activePlayerIds.map(() => "?").join(",");
      const [mrRows] = await connection.execute(
        `SELECT id, name, mr_emp_id, is_match_on, current_match_id
         FROM mrs
         WHERE is_match_on = 1
           AND id NOT IN (${placeholders})`,
        activePlayerIds
      );
      mrToTurnOff = mrRows || [];

      if (mrToTurnOff.length > 0) {
        await connection.execute(
          `UPDATE mrs
           SET is_match_on = 0, updated_at = CURRENT_TIMESTAMP
           WHERE is_match_on = 1
             AND id NOT IN (${placeholders})`,
          activePlayerIds
        );
      }
    } else {
      const [mrRows] = await connection.execute(
        `SELECT id, name, mr_emp_id, is_match_on, current_match_id
         FROM mrs
         WHERE is_match_on = 1`
      );
      mrToTurnOff = mrRows || [];

      if (mrToTurnOff.length > 0) {
        await connection.execute(
          `UPDATE mrs
           SET is_match_on = 0, updated_at = CURRENT_TIMESTAMP
           WHERE is_match_on = 1`
        );
      }
    }

    const Data = (mrToTurnOff || []).map((mr) => ({
      ...mr,
      is_match_on: 0,
    }));

    console.log("\n=== Room status update completed ===");
    console.log(`Total players updated: ${Data.length}`);

    if (Data.length > 0 && io) {
      io.emit("Join_Status_Updated", Data);
    }

    if (typeof updateMatchStatus === "function") {
      updateMatchStatus();
    }
  } catch (error) {
    console.error("Error in expireRoom (SQL):", error);
    console.error(error?.stack);
  } finally {
    if (connection) connection.release();
  }
};

/**
 * Update match status flags for MRs based on active matches (IST date).
 * Keeps Mongo intent: mark in-match MRs as on, others off, and emit updates.
 */
const updateMatchStatus = async () => {
  let connection;
  try {
    const io = getIo();
    const todayISO = getTodayISTString();

    const pool = getPool();
    connection = await pool.getConnection();

    const [activeMatchRows] = await connection.execute(
      `SELECT id
       FROM matches
       WHERE STR_TO_DATE(start_date, '%d-%m-%Y') <= ?
         AND DATE_ADD(STR_TO_DATE(end_date, '%d-%m-%Y'), INTERVAL 1 DAY) > ?`,
      [todayISO, todayISO]
    );
    const activeMatchIds = (activeMatchRows || []).map((r) => r.id);

    if (activeMatchIds.length === 0) return;

    const matchPlaceholders = activeMatchIds.map(() => "?").join(",");

    // ✅ Mongo parity: ONLY turn ON (skip if already on), set TEAMNAME + current_match_id
    await connection.execute(
      `UPDATE mrs m
       INNER JOIN match_players mp ON mp.player_id = m.id AND mp.role = 'MR'
       INNER JOIN matches mt ON mt.id = mp.match_id
       SET
         m.is_match_on = 1,
         m.current_match_id = mt.id,
         m.team_name = CASE
           WHEN mp.team_side = 'A' THEN mt.team_a
           WHEN mp.team_side = 'B' THEN mt.team_b
           ELSE m.team_name
         END,
         m.updated_at = CURRENT_TIMESTAMP
       WHERE mp.match_id IN (${matchPlaceholders})
         AND m.is_match_on = 0`,
      activeMatchIds
    );

    const [updatedRows] = await connection.execute(
      `SELECT DISTINCT m.id, m.name, m.mr_emp_id, m.is_match_on, m.current_match_id, m.team_name
       FROM mrs m
       INNER JOIN match_players mp ON mp.player_id = m.id AND mp.role = 'MR'
       WHERE mp.match_id IN (${matchPlaceholders})`,
      activeMatchIds
    );

    if (updatedRows.length > 0 && io) {
      io.emit("Join_Status_Updated", updatedRows);
    }

    // ✅ Today alert: only MRs not already notified today (optional duplicate prevention)
    const [todayEmpRows] = await connection.execute(
      `SELECT DISTINCT m.mr_emp_id
       FROM mrs m
       INNER JOIN match_players mp ON mp.player_id = m.id AND mp.role = 'MR'
       WHERE mp.match_id IN (${matchPlaceholders})
         AND m.mr_emp_id IS NOT NULL
         AND m.mr_emp_id <> ''
         AND (m.last_notified_date IS NULL OR m.last_notified_date < ?)`,
      [...activeMatchIds, todayISO]
    );
    const todayEmpIds = (todayEmpRows || []).map((r) => r.mr_emp_id);

    // ✅ FIX: open new connection inside callback (connection released in finally above)
    setTimeout(async () => {
      if (!todayEmpIds.length) return;
      let conn;
      try {
        conn = await getPool().getConnection();
        const notification = {
          notification: {
            title: "Match Alert",
            body: "You have a Match Scheduled Today. Please Check.",
          },
          data: {
            title: "Match Alert",
            body: "You have a Match Scheduled Today. Please Check.",
            type: "MatchAlertToday",
            messageId: uuidv4(),
          },
        };
        await sendMatchAlertsSql(conn, todayEmpIds, notification);
        const placeholders = todayEmpIds.map(() => "?").join(",");
        await conn.execute(
          `UPDATE mrs SET last_notified_date = ? WHERE mr_emp_id IN (${placeholders})`,
          [todayISO, ...todayEmpIds]
        );
      } catch (err) {
        console.error("Error in today match alert (setTimeout):", err);
      } finally {
        if (conn) conn.release();
      }
    }, 100);

    const [tomorrowMatchRows] = await connection.execute(
      `SELECT id
       FROM matches
       WHERE STR_TO_DATE(start_date, '%d-%m-%Y') = DATE_ADD(?, INTERVAL 1 DAY)`,
      [todayISO]
    );
    const tomorrowMatchIds = (tomorrowMatchRows || []).map((r) => r.id);
    if (tomorrowMatchIds.length > 0) {
      const tmPlaceholders = tomorrowMatchIds.map(() => "?").join(",");
      const [tomEmpRows] = await connection.execute(
        `SELECT DISTINCT m.mr_emp_id
         FROM mrs m
         INNER JOIN match_players mp ON mp.player_id = m.id AND mp.role = 'MR'
         WHERE mp.match_id IN (${tmPlaceholders})
           AND m.mr_emp_id IS NOT NULL
           AND m.mr_emp_id <> ''`,
        tomorrowMatchIds
      );
      const tomorrowEmpIds = (tomEmpRows || []).map((r) => r.mr_emp_id);
      if (tomorrowEmpIds.length > 0) {
        const msgAlert = getRandomString(tomorrowMatchAlert);
        const notification = {
          notification: {
            title: "Match Alert",
            body: msgAlert,
          },
          data: {
            title: "Match Alert",
            body: msgAlert,
            type: "TomorrowsMatchAlert",
            messageId: uuidv4(),
          },
        };
        await sendMatchAlertsSql(connection, tomorrowEmpIds, notification);
      }
    }
  } catch (error) {
    console.error("Error in updateMatchStatus (SQL):", error);
    console.error(error?.stack);
  } finally {
    if (connection) connection.release();
  }
};

function scheduleExpireRoomAtMidnightIST() {
  // Prevent duplicate jobs on hot reloads / multiple imports
  if (global.__expireRoomJob) return;

  // Use node-schedule with explicit timezone so it triggers at IST midnight
  const rule = new schedule.RecurrenceRule();
  rule.tz = "Asia/Kolkata";
  rule.hour = 0;
  rule.minute = 0;

  const job = schedule.scheduleJob(rule, () => {
    console.log("Running scheduled expireRoom job at midnight IST...");
    console.log("Current server time:", new Date().toString());
    expireRoom();
  });

  global.__expireRoomJob = job;
  try {
    const next = job?.nextInvocation?.();
    console.log(
      "[scheduler] expireRoom scheduled daily at 00:00 Asia/Kolkata. Next run:",
      next ? String(next) : "(unknown)"
    );
  } catch (_) {
    console.log("[scheduler] expireRoom scheduled daily at 00:00 Asia/Kolkata.");
  }
}

// Start scheduler when this module is loaded.
scheduleExpireRoomAtMidnightIST();

// // Optional: one-time test run after startup (set EXPIRE_ROOM_TEST_MINUTES=2, etc.)
// (() => {
//   const minutes = Number(process.env.EXPIRE_ROOM_TEST_MINUTES || "");
//   if (!Number.isFinite(minutes) || minutes <= 0) return;
//   if (global.__expireRoomTestJob) return;

//   const runAt = new Date(Date.now() + minutes * 60 * 1000);
//   global.__expireRoomTestJob = schedule.scheduleJob(runAt, () => {
//     console.log(`[scheduler] expireRoom test run fired (+${minutes} min).`);
//     expireRoom();
//   });
//   console.log(`[scheduler] expireRoom test run scheduled for: ${runAt.toString()}`);
// })();


const saveDeviceToken = async (req, res) => {
  let connection;
  try {
    const { token, MRID } = req.body;
    console.log(`[FCM] saveDeviceToken called — MRID: ${MRID}, token: ${token ? token.slice(0, 20) + "..." : "MISSING"}`);

    if (!token || !MRID) {
      console.log("[FCM] ❌ Missing token or MRID");
      return res.status(400).json({ message: "Token and MRID required" });
    }

    const pool = getPool();
    connection = await pool.getConnection();

    // Look up user across MR, SLM, FLM, TLM tables (app sends emp ID, not internal UUID)
    // mr_device_tokens FK references mrs, so only MR ids can be stored there.
    // For SLM/FLM/TLM we still accept the call gracefully but log a warning.
    const [mrRows] = await connection.execute(
      `SELECT id FROM mrs WHERE mr_emp_id = ?`,
      [MRID],
    );

    if (!mrRows.length) {
      console.log(`[FCM] ⚠️ MRID "${MRID}" not found in mrs table — token not saved (SLM/FLM/TLM tokens not supported in mr_device_tokens)`);
      return res.status(200).json({
        success: true,
        message: "Token acknowledged (non-MR user)",
      });
    }

    const userId = mrRows[0].id;

    await connection.execute(
      `INSERT INTO mr_device_tokens (mr_id, token)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE
         mr_id = VALUES(mr_id),
         created_at = CURRENT_TIMESTAMP`,
      [userId, token],
    );

    console.log(`[FCM] ✅ Token saved — mr_id: ${userId}, token: ${token.slice(0, 20)}...`);
    return res.status(200).json({
      success: true,
      message: "Device token saved",
    });

  } catch (error) {
    console.error("[FCM] ❌ saveDeviceToken error:", error.message);
    return res.status(500).json({
      message: "Internal Server Error",
    });
  } finally {
    if (connection) connection.release();
  }
};


const handleGetAllNotification = async (req, res) => {
  let connection;

  try {
    const CompanyName = req.params.companyName;

      const pool = getPool();
    connection = await pool.getConnection();
   
    const toDDMMYYYY = (val) => {
      if (!val) return "";
      const d = val instanceof Date ? val : new Date(val);
      if (Number.isNaN(d.getTime())) return "";
      const day = String(d.getDate()).padStart(2, "0");
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const year = String(d.getFullYear());
      return `${day}-${month}-${year}`;
    };

     const [rows] = await connection.execute(
      `SELECT id, message, company_name, created_at
       FROM notifications
       WHERE company_name = ?
       ORDER BY created_at DESC`,
      [CompanyName],
    );

    return res.status(200).json({
      success: true,
      message: "Notification Fetched Successfully",
      data: (rows || []).map((r) => ({
        _id: r.id,
        Message: r.message,
        CompanyName: r.company_name,
        DateOfCreation: toDDMMYYYY(r.created_at),
        __v: 0,
      })),
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }finally {
    if (connection) connection.release();
  }
};


module.exports = {
  handleAdminCreation,
  handleAdminLogin,
  handleExcelsheetUpload,
  handleScheduleMatchesAdmin,
  joinChallengeRoom,
  scheduleChallengeRoom,
  createBrand,
  handleGetUploadData,
  handleGetMrNames,
  handleGetPlayerDetails,
  GetAllRestrictedCompanyDetails,
  saveDeviceToken,
  handleGetAllNotification
};
