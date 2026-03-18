const { getPool } = require("../config/db");
const { v4: uuidv4 } = require("uuid");
const { getIo } = require("../WebSocket");

/**
 * POST /addCountLiveUser
 * Increment global live user count and record a single login entry.
 * Same response structure + socket behavior as Mongo AddCountLiveUser.
 */
const AddCountLiveUser = async (req, res) => {
  let connection;
  try {
    const { MRID, MRName, TeamName, userType, HQ, Region, Zone } = req.body;

    if (!MRID || !MRName || !TeamName || !userType || !HQ || !Region || !Zone) {
      return res
        .status(400)
        .json({ message: "Not Found User Required Details" });
    }

    const now = new Date();
    const hh = now.getHours().toString().padStart(2, "0");
    const mm = now.getMinutes().toString().padStart(2, "0");
    const formattedTime = `${hh}:${mm}`;
    const dd = now.getDate().toString().padStart(2, "0");
    const mo = (now.getMonth() + 1).toString().padStart(2, "0");
    const yyyy = now.getFullYear();
    const dateStr = `${dd}-${mo}-${yyyy}`;

    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();

    // Ensure a single live_users row exists, increment its counter
    const [rows] = await connection.execute(
      `SELECT id, live_user_count FROM live_users ORDER BY created_at ASC LIMIT 1`
    );
    let liveUserId;
    if (!rows || rows.length === 0) {
      liveUserId = uuidv4();
      await connection.execute(
        `INSERT INTO live_users (id, live_user_count) VALUES (?, 1)`,
        [liveUserId]
      );
    } else {
      liveUserId = rows[0].id;
      await connection.execute(
        `UPDATE live_users SET live_user_count = live_user_count + 1 WHERE id = ?`,
        [liveUserId]
      );
    }

    // Insert one detail row (no unbounded array growth; SQL stores all but queries can limit)
    const detailId = uuidv4();
    await connection.execute(
      `INSERT INTO live_user_details
         (id, live_user_id, mr_id, mr_name, team_name, user_type, hq, region, zone, date_of_live, time_of_live)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        detailId,
        liveUserId,
        MRID,
        MRName,
        TeamName,
        userType,
        HQ,
        Region,
        Zone,
        dateStr,
        formattedTime,
      ]
    );

    // Fetch current aggregate for socket emit
    const [liveRows] = await connection.execute(
      `SELECT id, live_user_count FROM live_users WHERE id = ? LIMIT 1`,
      [liveUserId]
    );

    await connection.commit();
    connection.release();
    connection = null;

    const io = getIo();
    if (io && liveRows && liveRows[0]) {
      // Mongo emits the full LiveUserModel; here we emit an object with compatible shape
      io.emit("LiveUser_Count", {
        _id: liveRows[0].id,
        LiveUser: liveRows[0].live_user_count,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Live User Count Success",
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
        connection.release();
      } catch (_) {}
    }
    console.error("❌ AddCountLiveUser error (SQL):", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

/**
 * POST /removeCountLiveUser
 * Decrement global live user count (no negative), emit updated count.
 * Same response structure + business logic as Mongo RemoveCountLiveUser.
 */
const RemoveCountLiveUser = async (req, res) => {
  let connection;
  try {
    const pool = getPool();
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [rows] = await connection.execute(
      `SELECT id, live_user_count FROM live_users ORDER BY created_at ASC LIMIT 1 FOR UPDATE`
    );

    if (!rows || rows.length === 0 || rows[0].live_user_count <= 0) {
      await connection.commit();
      connection.release();
      connection = null;
      return res.status(200).json({
        success: true,
        message: "No action taken as no live users are available.",
      });
    }

    const liveUserId = rows[0].id;
    const newCount = rows[0].live_user_count - 1;

    await connection.execute(
      `UPDATE live_users SET live_user_count = ? WHERE id = ?`,
      [newCount, liveUserId]
    );

    await connection.commit();
    connection.release();
    connection = null;

    const io = getIo();
    if (io) {
      io.emit("LiveUser_Count", {
        _id: liveUserId,
        LiveUser: newCount,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Count of live users Decrese successfully",
    });
  } catch (error) {
    if (connection) {
      try {
        await connection.rollback();
        connection.release();
      } catch (_) {}
    }
    console.error("❌ RemoveCountLiveUser error (SQL):", error);
    return res.status(500).json({
      success: false,
      message: "Internal Server Error",
    });
  }
};

module.exports = {
  AddCountLiveUser,
  RemoveCountLiveUser,
};

