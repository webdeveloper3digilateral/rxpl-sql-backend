const express = require("express");
const router = express.Router();
const multer = require("multer");
const fs = require("fs");
const {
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
  GetOdiMatchSummary,
  getMrRank,
  getAllTeamRank,
  fetchedBrandName,
  getAllTournamentMatchDataTeamWise,
  UploadProfilePhoto,
  DeleteProfilePhoto,
} = require("../controllers/MrController");

// Multer configuration for file uploads
const PrescriptionImage = "uploads";
if (!fs.existsSync(PrescriptionImage)) {
  fs.mkdirSync(PrescriptionImage);
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, PrescriptionImage);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + "-" + file.originalname);
  },
});

const upload = multer({ storage: storage });

const profileStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, PrescriptionImage);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + "-" + file.originalname);
  },
});

const profileUpload = multer({ storage: profileStorage });

// Login MR / SLM / FLM / TLM (same response shape as Mongo)
router.post("/login-mr", loginMr);

// Upload prescription data route
router.post(
  "/uploadPrescriptionData/:id/:matchId",
  upload.single("PrescriptionImage"),
  handleUploadPrescriptionData
);

// Reject or approve prescription upload (manager). body: { reason, modalTitle: 'Approved' | 'Rejected' }
router.put("/reject/:id/:mrId", handleRejection);

// Resubmit rejected prescription (MR). Same logic/response as Mongo.
router.put("/resubmitPrescription/:mrId/:uploadId", handleResubmit);

// Update prescription image (only for rejected uploads). Same logic/response as Mongo.
router.put(
  "/updatePrescriptionImage/:mrId/:uploadId",
  upload.single("prescriptionImage"),
  handleUpdatePrescriptionImage
);

// Get profile by user id (MR, FLM, SLM, or TLM)
router.get("/profile/:id", getProfileMr);

// Weekly leaderboard (same response shape as Mongo)
router.get("/getWeeklyLeaderboard", getWeeklyLeaderboard);

// Monthly leaderboard (same response shape as Mongo)
router.get("/getMonthlyLeaderboard", getMonthlyLeaderboard);

// Weekly team leaderboard (same response shape as Mongo)
router.get("/getWeeklyTeamLeaderboard", getWeeklyTeamLeaderboard);

// Monthly team leaderboard (same response shape as Mongo)
router.get("/getMonthlyTeamLeaderboard", getMonthlyTeamLeaderboard);

// Captain (SLM/FLM/TLM) match stats: TotalMatches, userWinCount, userLossCount, userDrawCount
router.get("/getCaptainDetails/:id", GetCaptainDetails);

// Match IDs for MR where today (IST) is within match date range and MR is in room
router.get("/onlyGetMatchId/:mrId", GetMatchIdMr);

// All match data (after verifying user exists). Same response shape as Mongo.
router.get("/MatchDataFetch/:mrId", fetchMatchData);

// Tournament summary for one MR. Same response shape as Mongo.
router.get("/getTournamentMatchData/:mrId", GetTournamentDataSummary);

// ODI summary for one MR. Same response shape as Mongo.
router.get("/getOdiMatchData/:mrId", GetOdiMatchSummary);

// Profile photo upload/delete (MR/FLM/SLM/TLM). Same response shape as Mongo.
router.post(
  "/ProfilePhoto/:Id",
  profileUpload.single("profileImage"),
  UploadProfilePhoto
);
router.delete("/ProfilePhoto/:Id", DeleteProfilePhoto);

// MR rank by company (business unit). Same response shape as Mongo.
router.get("/getMrRank/:companyName", getMrRank);

// All team rank (FLM+SLM+TLM merged by TeamName, normalized MatchesCount). Same response shape as Mongo.
router.get("/getAllTeamRank", getAllTeamRank);

// All tournament match data team-wise. Same response shape as Mongo.
router.get(
  "/getAllTournamentMatchDataTeamWise",
  getAllTournamentMatchDataTeamWise
);

// Fetched brand name
router.get("/fetchedBrandName", fetchedBrandName);

module.exports = router;
