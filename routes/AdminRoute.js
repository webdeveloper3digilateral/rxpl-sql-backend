const express = require("express");
const router = express.Router();
const multer = require("multer");
const fs = require("fs");

const {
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
  handleGetAllNotification,
} = require("../controllers/AdminController");

// Multer configuration for file uploads
const upload = multer({ dest: "uploads/" });

// Ensure uploads directory exists
if (!fs.existsSync("uploads")) {
  fs.mkdirSync("uploads");
}

// Admin creation route
router.route("/create-admin").post(handleAdminCreation);

// Admin login route
router.route("/admin-login").post(handleAdminLogin);

// Excel sheet upload route
router.post(
  "/upload-excelSheet-admin/:id",
  upload.single("file"),
  handleExcelsheetUpload,
);

router.post("/brands", createBrand);

// Schedule matches from Excel (SQL version)
router.post(
  "/scheduleMatchesAdmin/:id",
  upload.single("file"),
  handleScheduleMatchesAdmin,
);

// Join One Day International Match challenge (SQL version)
router.post("/joinChallengeRoom/:id", joinChallengeRoom);

// Schedule One Day International Match by IDs (SQL version)
router.post("/scheduleChallenge/:id", scheduleChallengeRoom);

// Get upload data by user id (MR/FLM/SLM/TLM/Admin) - optimized SQL, same response shape as Mongo
router.get("/getUploadData/:id", handleGetUploadData);

// Get MR names
router.get("/getMrNames", handleGetMrNames);

// Get player (MR) details by name – same response shape as Mongo
router.get("/playerDetails/:mrName", handleGetPlayerDetails);

router.get("/getRestrictedComapanyDetails/:companyName",GetAllRestrictedCompanyDetails);

router.post("/save-device-token", saveDeviceToken);

router.get('/getAllNotification/:companyName', handleGetAllNotification);


module.exports = router;
