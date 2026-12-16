const express = require("express");
const { requireAuth } = require("../middleware/auth");
const { getModulesForRole, getRoleLabel } = require("../permissions");
const { computeBalances, computeStockRollover, computeStockOverview } = require("../services/stockService");
const { getIstDateString } = require("../utils/dateIst");

async function safeQuery(fn, fallbackValue) {
  try {
    return await fn();
  } catch (err) {
    if (/Unsupported query|Unhandled.*SQL/i.test(String(err && err.message))) {
      return fallbackValue;
    }
    throw err;
  }
}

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
        const todayIst = getIstDateString();
        const [combinedRow, stockOverview] = await Promise.all([
          safeQuery(async () => {
            const combinedRes = await pool.query(
              `SELECT
                 (SELECT COUNT(*) FILTER (WHERE active = TRUE)::int FROM users) AS active_count,
                 (SELECT COUNT(*) FILTER (WHERE active = FALSE)::int FROM users) AS inactive_count,
                 (SELECT COUNT(*)::int FROM audit_log) AS audit_count,
                 (SELECT COUNT(*)::int FROM correction_requests WHERE status = 'pending') AS pending_count,
                 (SELECT COUNT(*) FILTER (WHERE status = 'pending')::int FROM pending_orders) AS pending_orders_count,
                 (SELECT COALESCE(SUM(full_quantity) FILTER (WHERE status = 'pending'), 0)::int FROM pending_orders) AS pending_bookings_cylinders,
                 (SELECT COALESCE(SUM(full_quantity) FILTER (WHERE status = 'cancelled'), 0)::int FROM pending_orders) AS cancelled_orders_cylinders,
                 (SELECT COUNT(*) FILTER (WHERE status = 'open')::int FROM trips) AS open_trips_count,
                 (SELECT COALESCE(SUM(full_dispatched) FILTER (WHERE status = 'cancelled'), 0)::int FROM trips) AS cancelled_dispatch_cylinders,
                 (SELECT COUNT(*)::int FROM trip_requests WHERE status = 'pending') AS pending_trip_requests,
                 (SELECT COUNT(*)::int FROM physical_stock_counts WHERE status = 'discrepancy_flagged') AS discrepancy_count`
            );
            if (
              combinedRes.rows.length === 1 &&
              Object.prototype.hasOwnProperty.call(combinedRes.rows[0], "active_count") &&
              Object.prototype.hasOwnProperty.call(combinedRes.rows[0], "discrepancy_count")
            ) {
              return combinedRes.rows[0];
            }
            return null;
          }, null),
          safeQuery(() => computeStockOverview(pool, todayIst), null)
        ]);

        let usersCountRes;
        let auditCountRes;
        let pendingCorrRes;
        let balances;
        let rollover;
        let ordersRes;
        let tripsRes;
        let tripReqRes;
        let countsRes;

        if (combinedRow && stockOverview) {
          usersCountRes = { rows: [combinedRow] };
          auditCountRes = { rows: [combinedRow] };
          pendingCorrRes = { rows: [combinedRow] };
          balances = stockOverview.balances;
          rollover = stockOverview.rollover;
          ordersRes = { rows: [combinedRow] };
          tripsRes = { rows: [combinedRow] };
          tripReqRes = { rows: [combinedRow] };
          countsRes = { rows: [combinedRow] };
        } else {
          [
            usersCountRes,
            auditCountRes,
            pendingCorrRes,
            balances,
            rollover,
            ordersRes,
            tripsRes,
            tripReqRes,
            countsRes
          ] = await Promise.all([
            pool.query(
              `SELECT
                 COUNT(*) FILTER (WHERE active = TRUE)::int AS active_count,
                 COUNT(*) FILTER (WHERE active = FALSE)::int AS inactive_count
               FROM users`
            ),
            pool.query("SELECT COUNT(*)::int AS audit_count FROM audit_log"),
            safeQuery(
              () => pool.query("SELECT COUNT(*)::int AS pending_count FROM correction_requests WHERE status = 'pending'"),
              { rows: [{ pending_count: 0 }] }
            ),
            stockOverview
              ? Promise.resolve(stockOverview.balances)
              : safeQuery(
                  () => computeBalances(pool),
                  { full: 0, empty: 0, damaged: 0, missing_disputed: 0, at_filling_plant: 0, with_agents: 0, totalTracked: 0 }
                ),
            stockOverview
              ? Promise.resolve(stockOverview.rollover)
              : safeQuery(
                  () => computeStockRollover(pool, todayIst),
                  null
                ),
            safeQuery(
              () =>
                pool.query(
                  `SELECT
                     COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_orders_count,
                     COALESCE(SUM(full_quantity) FILTER (WHERE status = 'pending'), 0)::int AS pending_bookings_cylinders,
                     COALESCE(SUM(full_quantity) FILTER (WHERE status = 'cancelled'), 0)::int AS cancelled_orders_cylinders
                   FROM pending_orders`
                ),
              { rows: [{ pending_orders_count: 0, pending_bookings_cylinders: 0, cancelled_orders_cylinders: 0 }] }
            ),
            safeQuery(
              () =>
                pool.query(
                  `SELECT
                     COUNT(*) FILTER (WHERE status = 'open')::int AS open_trips_count,
                     COALESCE(SUM(full_dispatched) FILTER (WHERE status = 'cancelled'), 0)::int AS cancelled_dispatch_cylinders
                   FROM trips`
                ),
              { rows: [{ open_trips_count: 0, cancelled_dispatch_cylinders: 0 }] }
            ),
            safeQuery(
              () => pool.query("SELECT COUNT(*)::int AS pending_trip_requests FROM trip_requests WHERE status = 'pending'"),
              { rows: [{ pending_trip_requests: 0 }] }
            ),
            safeQuery(
              () => pool.query("SELECT COUNT(*)::int AS discrepancy_count FROM physical_stock_counts WHERE status = 'discrepancy_flagged'"),
              { rows: [{ discrepancy_count: 0 }] }
            )
          ]);
        }

        const activeStaffCount = Number(usersCountRes.rows[0].active_count || 0);
        const inactiveStaffCount = Number(usersCountRes.rows[0].inactive_count || 0);
        const ordRow = ordersRes.rows[0] || {};
        const trpRow = tripsRes.rows[0] || {};

        payload.stats = {
          activeStaffCount,
          inactiveStaffCount,
          totalStaffCount: activeStaffCount + inactiveStaffCount,
          auditEntryCount: Number(auditCountRes.rows[0].audit_count || 0),
          pendingCorrectionsCount: Number((pendingCorrRes.rows[0] && pendingCorrRes.rows[0].pending_count) || 0),
          definedRolesCount: 6,
          stockFull: Number(balances.full || 0),
          stockEmpty: Number(balances.empty || 0),
          stockDamaged: Number(balances.damaged || 0),
          stockMissing: Number(balances.missing_disputed || 0),
          stockAtPlant: Number(balances.at_filling_plant || 0),
          stockWithAgents: Number(balances.with_agents || 0),
          stockTotal: Number(balances.totalTracked || 0),
          currentDateIst: todayIst,
          previousDateIst: rollover ? rollover.previousDateIst : null,
          openingFull: rollover ? Number(rollover.opening.full || 0) : Number(balances.full || 0),
          openingEmpty: rollover ? Number(rollover.opening.empty || 0) : Number(balances.empty || 0),
          receivedAfterMidnightFull: rollover ? Number(rollover.receivedAfterMidnight.full || 0) : 0,
          receivedAfterMidnightEmpty: rollover ? Number(rollover.receivedAfterMidnight.empty || 0) : 0,
          pendingBookingsCount: Number(ordRow.pending_orders_count || 0),
          pendingBookingsCylinders: Number(ordRow.pending_bookings_cylinders || 0),
          cancelledOrdersCylinders: Number(ordRow.cancelled_orders_cylinders || 0),
          cancelledDispatchCylinders: Number(trpRow.cancelled_dispatch_cylinders || 0),
          cylindersCancelled:
            Number(ordRow.cancelled_orders_cylinders || 0) + Number(trpRow.cancelled_dispatch_cylinders || 0),
          openTripsCount: Number(trpRow.open_trips_count || 0),
          pendingTripRequestsCount: Number((tripReqRes.rows[0] && tripReqRes.rows[0].pending_trip_requests) || 0),
          unresolvedDiscrepanciesCount: Number((countsRes.rows[0] && countsRes.rows[0].discrepancy_count) || 0)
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
