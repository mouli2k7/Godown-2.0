# Hardware & Stack Validation Findings (Starter)

> **Source:** [README.md Phase 0 Hardware Questions](../README.md#hardware-questions-to-answer) and [Open Questions](../README.md#open-questions).  
> **Rule:** Neither the fingerprint scanner nor the backend/database/hosting stack is selected yet (**TBD**). This file tracks what must be validated with real hardware and owner decisions before Phase 7 production integration.

---

## 1. Fingerprint Scanner Questions (All TBD)

| # | Question | Status | Why it matters |
|---|---|---|---|
| 1 | Which fingerprint scanner model and SDK will be used? | **TBD** | Determines driver/OS support and matching accuracy in godown conditions (dust, moisture, speed). |
| 2 | Can it enroll and identify **3 fingers per employee** (thumb, index, middle)? | **TBD (Hardware validation required)** | Any one of the 3 registered fingers must work for attendance and dispatch/return confirmation. |
| 3 | How does the scanner communicate with the web application? | **TBD** | Determines whether a browser API (e.g., WebUSB/WebHID) works directly or a local service is needed. |
| 4 | Does it support secure matching and storage of **protected templates** rather than raw images? | **TBD** | Required by Core Principle / privacy guidelines to protect employee biometric data. |
| 5 | Can a web page talk to the scanner directly, or is a small **local helper program** required on the connected PC/tablet? | **TBD (Hardware validation required)** | Directly affects hosting setup, entrance kiosk hardware choice, and godown phone/PC workflow. |

---

## 2. Kiosk & Godown Hardware Context (From DESIGN.md & README)

- **Entrance attendance kiosk:** Assumed to be a 10-inch tablet in landscape or a PC monitor with the scanner attached (**TBD**).
- **Godown dispatch/return:** Godown and delivery staff operate primarily on phones/tablets (`360 px`–`768 px`), often standing or moving quickly. If the scanner plugs only into a godown PC or tablet via USB, the confirmation station layout must account for that physical setup.
- **Internet reliability:** Godown internet may be unreliable; offline runtime assets are bundled in the prototype, and live failure handling during transactions is **TBD**.

---

## 3. Backend, Database, and Hosting Stack (Deferred)

Per owner instruction and README v1.1:
- **Prototype Phases 0–6:** Plain HTML, CSS, and JavaScript (`localStorage` via `assets/js/api.js` + `scanner-sim.js`). No database or backend server required yet.
- **Production Stack (Backend, Database, Hosting):** **TBD** — to be selected by the owner once prototype screens are validated or when database persistence is ready to be added.

---

## 4. Validation Checklist Before Live Pilot (Phase 7)

- [ ] Test candidate scanner model with multiple staff members (dry, dusty, and damp fingers).
- [ ] Verify 1:N identification speed (~20 employees × 3 fingers = up to 60 templates).
- [ ] Verify failed scan and disconnected cable behavior ("Not confirmed" with zero partial saves).
- [ ] Confirm browser-to-scanner bridge (direct vs. local helper daemon) on target OS/devices.
