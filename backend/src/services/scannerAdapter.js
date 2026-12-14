const crypto = require("crypto");
const { VALID_SCANNER_MODES } = require("../config");

const UNAVAILABLE_MSG =
  "Fingerprint scanner not available. Check that the scanner is plugged in and its program is running, then try again.";
const DEVICE_NOT_IMPLEMENTED_MSG =
  "Real fingerprint scanner device mode is not implemented yet.";
const SIMULATOR_BANNER_MSG =
  "Simulated scanner. Not real fingerprints.";

function createScannerAdapter({ mode = "none", isProduction = false } = {}) {
  const normalizedMode = String(mode || "none").trim().toLowerCase();

  if (!VALID_SCANNER_MODES.includes(normalizedMode)) {
    throw new Error(`Invalid SCANNER_MODE "${normalizedMode}". Expected one of: none, simulator, device.`);
  }
  if (isProduction && normalizedMode === "simulator") {
    throw new Error("Refusing to initialize scanner simulator when NODE_ENV=production.");
  }

  function getStatus() {
    if (normalizedMode === "simulator") {
      return {
        mode: "simulator",
        available: true,
        isSimulated: true,
        message: SIMULATOR_BANNER_MSG
      };
    }
    if (normalizedMode === "device") {
      return {
        mode: "device",
        available: false,
        isSimulated: false,
        message: DEVICE_NOT_IMPLEMENTED_MSG
      };
    }
    return {
      mode: "none",
      available: false,
      isSimulated: false,
      message: UNAVAILABLE_MSG
    };
  }

  function enroll(employee, fingerPosition, options = {}) {
    if (normalizedMode === "none") {
      return {
        ok: false,
        httpStatus: 503,
        status: "unavailable",
        error: UNAVAILABLE_MSG
      };
    }
    if (normalizedMode === "device") {
      return {
        ok: false,
        httpStatus: 501,
        status: "not_implemented",
        error: DEVICE_NOT_IMPLEMENTED_MSG
      };
    }

    // simulator mode
    if (options.outcome === "no_connection") {
      return {
        ok: false,
        httpStatus: 503,
        status: "no_connection",
        error: "Not confirmed. The scanner lost its connection. Nothing was saved."
      };
    }
    if (options.outcome === "not_matched") {
      return {
        ok: false,
        httpStatus: 400,
        status: "not_matched",
        error: "Could not capture a clear print. Place the finger flat on the sensor and try again."
      };
    }

    const rawTemplate = options.protectedTemplate
      ? String(options.protectedTemplate)
      : `sim-tpl-${employee.employee_code || employee.id}-${fingerPosition}-${crypto.randomBytes(6).toString("hex")}`;

    if (/^data:image\//i.test(rawTemplate)) {
      return {
        ok: false,
        httpStatus: 400,
        status: "invalid_template",
        error: "Raw fingerprint images are not allowed; use a protected template."
      };
    }
    if (rawTemplate.length < 8) {
      return {
        ok: false,
        httpStatus: 400,
        status: "invalid_template",
        error: "Protected fingerprint template is required."
      };
    }

    return {
      ok: true,
      isSimulated: true,
      employee,
      fingerPosition,
      protectedTemplate: rawTemplate
    };
  }

  function identify(candidates = [], options = {}) {
    if (normalizedMode === "none") {
      return {
        ok: false,
        httpStatus: 503,
        status: "unavailable",
        error: UNAVAILABLE_MSG
      };
    }
    if (normalizedMode === "device") {
      return {
        ok: false,
        httpStatus: 501,
        status: "not_implemented",
        error: DEVICE_NOT_IMPLEMENTED_MSG
      };
    }

    if (options.outcome === "no_connection") {
      return {
        ok: false,
        httpStatus: 503,
        status: "no_connection",
        error: "Not confirmed. The scanner lost its connection. Nothing was saved."
      };
    }
    if (options.outcome === "not_matched") {
      return {
        ok: false,
        httpStatus: 400,
        status: "not_matched",
        error: "Fingerprint not recognised. Nothing was saved. Try again or use another registered finger."
      };
    }

    const targetId = String(options.employeeId || "").trim();
    const match = candidates.find(
      (emp) =>
        emp.employee_code?.toLowerCase() === targetId.toLowerCase() ||
        String(emp.id) === targetId
    );
    if (!match) {
      return {
        ok: false,
        httpStatus: 404,
        status: "not_matched",
        error: "No active employee matched this scan."
      };
    }

    return {
      ok: true,
      isSimulated: true,
      employee: match,
      fingerPosition: options.fingerPosition || ""
    };
  }

  return {
    mode: normalizedMode,
    getStatus,
    enroll,
    identify
  };
}

module.exports = {
  UNAVAILABLE_MSG,
  DEVICE_NOT_IMPLEMENTED_MSG,
  SIMULATOR_BANNER_MSG,
  createScannerAdapter
};
