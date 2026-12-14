/* ==========================================================================
   Fingerprint Scanner Adapter — Client Side (assets/js/scanner-sim.js)
   Exposes: getMode(), setMode(), enroll(employee, fingerPosition, options),
   and identify(candidates, options).
   Default mode is "none" so the app never pretends a scanner exists.
   ========================================================================== */

(function () {
  var FINGER_LABELS = {
    thumb: "Thumb",
    index: "Index",
    middle: "Middle"
  };

  var UNAVAILABLE_MSG =
    "Fingerprint scanner not available. Check that the scanner is plugged in and its program is running, then try again.";
  var DEVICE_NOT_IMPLEMENTED_MSG =
    "Real fingerprint scanner device mode is not implemented yet.";

  var currentMode = "none";

  function delay(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, ms || 0);
    });
  }

  function makeProtectedTemplate(employeeCode, fingerPosition) {
    var salt = Math.random().toString(36).slice(2, 10);
    return "sim-tpl-" + String(employeeCode || "emp").toLowerCase() + "-" + fingerPosition + "-" + Date.now() + "-" + salt;
  }

  window.HPG_SCANNER = {
    FINGER_LABELS: FINGER_LABELS,
    UNAVAILABLE_MSG: UNAVAILABLE_MSG,
    DEVICE_NOT_IMPLEMENTED_MSG: DEVICE_NOT_IMPLEMENTED_MSG,

    getMode: function () {
      return currentMode;
    },

    setMode: function (mode) {
      var normalized = String(mode || "none").trim().toLowerCase();
      if (normalized === "none" || normalized === "simulator" || normalized === "device") {
        currentMode = normalized;
      } else {
        currentMode = "none";
      }
      return currentMode;
    },

    enroll: function (employee, fingerPosition, options) {
      var opts = options || {};
      var outcome = opts.outcome || "success";
      var waitMs = typeof opts.delayMs === "number" ? opts.delayMs : 220;

      return delay(waitMs).then(function () {
        if (currentMode === "none") {
          return {
            ok: false,
            status: "unavailable",
            error: UNAVAILABLE_MSG
          };
        }
        if (currentMode === "device") {
          return {
            ok: false,
            status: "not_implemented",
            error: DEVICE_NOT_IMPLEMENTED_MSG
          };
        }
        if (!employee || !employee.id) {
          return {
            ok: false,
            status: "not_matched",
            error: "Select an employee before scanning a finger."
          };
        }
        if (!FINGER_LABELS[fingerPosition]) {
          return {
            ok: false,
            status: "not_matched",
            error: "Choose thumb, index, or middle finger."
          };
        }
        if (outcome === "no_connection") {
          return {
            ok: false,
            status: "no_connection",
            error: "Not confirmed. The scanner lost its connection. Nothing was saved."
          };
        }
        if (outcome === "not_matched") {
          return {
            ok: false,
            status: "not_matched",
            error: "Could not capture a clear print. Place the finger flat on the sensor and try again."
          };
        }

        return {
          ok: true,
          status: "confirmed",
          isSimulated: true,
          employee: employee,
          fingerPosition: fingerPosition,
          protectedTemplate: makeProtectedTemplate(employee.employeeCode || employee.id, fingerPosition)
        };
      });
    },

    identify: function (candidates, options) {
      var opts = options || {};
      var outcome = opts.outcome || "success";
      var waitMs = typeof opts.delayMs === "number" ? opts.delayMs : 220;
      var list = Array.isArray(candidates) ? candidates : [];

      return delay(waitMs).then(function () {
        if (currentMode === "none") {
          return {
            ok: false,
            status: "unavailable",
            error: UNAVAILABLE_MSG
          };
        }
        if (currentMode === "device") {
          return {
            ok: false,
            status: "not_implemented",
            error: DEVICE_NOT_IMPLEMENTED_MSG
          };
        }
        if (outcome === "no_connection") {
          return {
            ok: false,
            status: "no_connection",
            error: "Not confirmed. The scanner lost its connection. Nothing was saved."
          };
        }
        if (outcome === "not_matched") {
          return {
            ok: false,
            status: "not_matched",
            error: "Fingerprint not recognised. Nothing was saved. Try again or use another registered finger."
          };
        }

        var target = null;
        if (opts.selectedEmployeeId) {
          for (var i = 0; i < list.length; i++) {
            if (list[i].id === opts.selectedEmployeeId || list[i].employeeCode === opts.selectedEmployeeId) {
              target = list[i];
              break;
            }
          }
        } else {
          for (var j = 0; j < list.length; j++) {
            if (list[j].enrolledFingers && list[j].enrolledFingers.length > 0) {
              target = list[j];
              break;
            }
          }
        }

        if (!target) {
          return {
            ok: false,
            status: "not_matched",
            error: "Fingerprint not recognised. No matching enrolled employee found."
          };
        }

        var enrolled = target.enrolledFingers || [];
        if (enrolled.length === 0) {
          return {
            ok: false,
            status: "not_matched",
            error: target.name + " has no enrolled fingers yet. Enroll at least one finger first."
          };
        }

        var finger = opts.fingerPosition && enrolled.indexOf(opts.fingerPosition) !== -1
          ? opts.fingerPosition
          : enrolled[0];

        return {
          ok: true,
          status: "confirmed",
          isSimulated: true,
          employee: target,
          fingerPosition: finger
        };
      });
    }
  };
})();
