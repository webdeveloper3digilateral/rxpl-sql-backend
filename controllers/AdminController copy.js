const { getPool } = require("../config/db");
const xlsx = require("xlsx");
const jwt = require("jsonwebtoken");
const { v4: uuidv4 } = require("uuid");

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

/**
 * Get MR ids under a TLM/SLM/FLM by id (uuid). Returns { mrIds, userRole, userTeam } or null.
 */
async function getUserHierarchyMrIds(connection, userId) {
  const roleMap = { Tlm: "TLM", Slm: "SLM", Flm: "FLM" };
  // Try TLM first (id = tlms.id)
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
      `INSERT INTO room_managers (id, room_id, manager_id, manager_type) VALUES (?, ?, ?, 'ACCEPTED')`,
      [uuidv4(), roomPk, id]
    );
    await connection.execute(
      `DELETE FROM room_players WHERE room_id = ? AND player_id = ? AND player_type = 'ALLOWED_MEMBER'`,
      [roomPk, id]
    );

    const matchId = uuidv4();
    const startDate = room.challenge_date || "";
    const endDate = room.challenge_end_date || "";

    await connection.execute(
      `INSERT INTO matches (id, creator_id, creator_role, team_a, team_b, start_date, end_date, room_id, is_tournament)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [matchId, creatorId, hierarchy.userRole, opponentTeam, userTeam, startDate, endDate, roomId]
    );

    for (const pid of roomPlayersA) {
      await connection.execute(
        `INSERT INTO match_players (id, match_id, player_id, player_type) VALUES (?, ?, ?, 'ROOM_PLAYER_A')`,
        [uuidv4(), matchId, pid]
      );
      await connection.execute(
        `INSERT INTO match_players (id, match_id, player_id, player_type) VALUES (?, ?, ?, 'ROOM_PLAYER')`,
        [uuidv4(), matchId, pid]
      );
    }
    for (const pid of playerBarray) {
      await connection.execute(
        `INSERT INTO match_players (id, match_id, player_id, player_type) VALUES (?, ?, ?, 'ROOM_PLAYER_B')`,
        [uuidv4(), matchId, pid]
      );
      await connection.execute(
        `INSERT INTO match_players (id, match_id, player_id, player_type) VALUES (?, ?, ?, 'ROOM_PLAYER')`,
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

    await connection.commit();

    if (io) {
      const matchData = {
        id: matchId,
        creatorId,
        creatorRole: hierarchy.userRole,
        teamA: opponentTeam,
        teamB: userTeam,
        startDate,
        endDate,
        roomId,
        roomPlayers: allRoomPlayers,
        roomPlayersA,
        roomPlayersB: playerBarray,
        membersAccepted: [id],
      };
      io.emit("Match_Updated", matchData);
      io.emit("Join_Status_Updated", allRoomPlayers);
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
      `SELECT m.id FROM mrs m INNER JOIN flms f ON m.flm_id = f.id INNER JOIN slms s ON f.slm_id = s.id WHERE s.tlm_id = ?`,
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
 * Internal: auto-join a user (by emp id) to a room and create match. Used by scheduleChallengeRoom.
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
  if (!creator || creator.creatorRole !== (room.creator_role || "").toUpperCase()) return;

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
  const playerBarray = creator.players;
  const userTeam = creator.teamName;
  const opponentTeam = room.team_name || "";
  const creatorId = room.creator_id || "";

  await connection.execute(
    `INSERT INTO room_managers (id, room_id, manager_id, manager_type) VALUES (?, ?, ?, 'ACCEPTED')`,
    [uuidv4(), roomPk, creator.creatorId]
  );

  const matchId = uuidv4();
  const startDate = room.challenge_date || "";
  const endDate = room.challenge_end_date || "";

  await connection.execute(
    `INSERT INTO matches (id, creator_id, creator_role, team_a, team_b, start_date, end_date, room_id, is_tournament)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [matchId, creatorId, creator.creatorRole, opponentTeam, userTeam, startDate, endDate, roomId]
  );

  for (const pid of roomPlayersA) {
    await connection.execute(
      `INSERT INTO match_players (id, match_id, player_id, player_type) VALUES (?, ?, ?, 'ROOM_PLAYER_A')`,
      [uuidv4(), matchId, pid]
    );
    await connection.execute(
      `INSERT INTO match_players (id, match_id, player_id, player_type) VALUES (?, ?, ?, 'ROOM_PLAYER')`,
      [uuidv4(), matchId, pid]
    );
  }
  for (const pid of playerBarray) {
    await connection.execute(
      `INSERT INTO match_players (id, match_id, player_id, player_type) VALUES (?, ?, ?, 'ROOM_PLAYER_B')`,
      [uuidv4(), matchId, pid]
    );
    await connection.execute(
      `INSERT INTO match_players (id, match_id, player_id, player_type) VALUES (?, ?, ?, 'ROOM_PLAYER')`,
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
      creatorRole: creator.creatorRole,
      teamA: opponentTeam,
      teamB: userTeam,
      startDate,
      endDate,
      roomId,
      roomPlayers: allRoomPlayers,
      roomPlayersA,
      roomPlayersB: playerBarray,
      membersAccepted: [creator.creatorId],
      isTournament: true,
    };
    io.emit("Match_Updated", matchData);
  }
}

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
        `INSERT INTO room_players (id, room_id, player_id, player_type) VALUES (?, ?, ?, 'PLAYER')`,
        [uuidv4(), roomPk, playerId]
      );
    }
    for (const managerId of notifyUserIds) {
      await connection.execute(
        `INSERT INTO room_players (id, room_id, player_id, player_type) VALUES (?, ?, ?, 'ALLOWED_MEMBER')`,
        [uuidv4(), roomPk, managerId]
      );
    }

    await connection.commit();

    if (io) {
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

module.exports = {
  handleAdminCreation,
  handleAdminLogin,
  handleExcelsheetUpload,
  joinChallengeRoom,
  scheduleChallengeRoom,
};
