const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { getModulesForRole, getRoleLabel } = require("../permissions");

function createDashboardRouter({ pool }) {
  const router = express.Router();

  router.get("/", requireAuth, async (req, res, next) => {
    try {
      const role = req.user.role;
      const payload = {
        role,
        roleLabel: getRoleLabel(role),
        modules: getModulesForRole(role),
        stats: null
      };

      if (role === "admin") {
        const usersCountRes = await pool.query(
          `SELECT
             COUNT(*) FILTER (WHERE active = TRUE)::int AS active_count,
             COUNT(*) FILTER (WHERE active = FALSE)::int AS inactive_count
           FROM users`
        );
        const auditCountRes = await pool.query(
          "SELECT COUNT(*)::int AS audit_count FROM audit_log"
        );

        payload.stats = {
          activeStaffCount: Number(usersCountRes.rows[0].active_count || 0),
          inactiveStaffCount: Number(usersCountRes.rows[0].inactive_count || 0),
          auditEntryCount: Number(auditCountRes.rows[0].audit_count || 0),
          definedRolesCount: 5
        };
      }

      return res.json(payload);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createDashboardRouter
};
