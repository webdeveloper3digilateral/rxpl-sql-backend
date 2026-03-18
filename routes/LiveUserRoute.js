const express = require("express");
const router = express.Router();

const {
  AddCountLiveUser,
  RemoveCountLiveUser,
} = require("../controllers/LiveUserController");

// Live user count tracking (same API as Mongo)
router.post("/addCountLiveUser", AddCountLiveUser);
router.post("/removeCountLiveUser", RemoveCountLiveUser);

module.exports = router;

