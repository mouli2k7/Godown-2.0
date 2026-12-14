const express = require("express");
const { requireAuth } = require("../middleware/auth");

function createScannerRouter({ scannerAdapter }) {
  const router = express.Router();

  router.get("/status", requireAuth, (req, res) => {
    return res.json(scannerAdapter.getStatus());
  });

  return router;
}

module.exports = {
  createScannerRouter
};
