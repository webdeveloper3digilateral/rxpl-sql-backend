// const mysql = require("mysql2/promise");
// const dotenv = require("dotenv");

// dotenv.config();

// let pool;

// const connectDB = async () => {
//   try {
//     pool = mysql.createPool({
//       host: process.env.DB_HOST,
//       user: process.env.DB_USER,
//       password: process.env.DB_PASSWORD,
//       database: process.env.DB_NAME,
//       waitForConnections: true,
//       connectionLimit: 10,
//       queueLimit: 0,
//       enableKeepAlive: true,
//       keepAliveInitialDelay: 10000,
//     });

//     // Test connection
//     const connection = await pool.getConnection();
//     console.log("MySQL Connected Successfully ✅");
//     connection.release();
//   } catch (error) {
//     console.error("Database connection failed ❌", error);
//     process.exit(1);
//   }
// };

// module.exports = { connectDB, pool };
const mysql = require("mysql2/promise");
const dotenv = require("dotenv");

dotenv.config();

let pool;

const connectDB = async () => {
  try {
    pool = mysql.createPool({
      host: process.env.DB_HOST,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
    });

    const connection = await pool.getConnection();
    console.log("MySQL Connected Successfully ✅");
    connection.release();
  } catch (error) {
    console.error("Database connection failed ❌", error);
    process.exit(1);
  }
};

const getPool = () => {
  if (!pool) {
    throw new Error("Pool not initialized. Call connectDB first.");
  }
  return pool;
};

module.exports = { connectDB, getPool };
