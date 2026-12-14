# Hardware & Stack Validation Findings

> **Source:** [README.md Phase 0 Hardware Questions](../README.md#hardware-questions-to-answer) and [Open Questions](../README.md#open-questions).  
> **Rule:** The fingerprint scanner model/SDK is **not selected yet (TBD)**. Real hardware integration (`SCANNER_MODE=device`) is **not implemented** and will only be added after these questions are settled.

---

## 1. Scanner Mode Configuration (`SCANNER_MODE`)

Configured in `.env` (and `.env.example`):

| `SCANNER_MODE` | Behavior | Allowed in `NODE_ENV=production`? |
|---|---|---|
| `none` *(default)* | `enroll()` and `identify()` fail with `"Fingerprint scanner not available..."`. Nothing is saved; UI shows manual attendance guidance and a **Check scanner again** button. | Yes |
| `simulator` | For development and demos only. Every enrollment/kiosk screen shows `"Simulated scanner. Not real fingerprints."` and tags database rows with `is_simulated = TRUE`. | **No** (server refuses to start) |
| `device` *(reserved)* | Reserved for the real scanner adapter after hardware validation. Currently reports `"not implemented"` and saves nothing. | Yes (once implemented) |

To preview or remove any simulator-created templates or attendance rows from PostgreSQL:
```bash
npm run cleanup:simulator              # Dry run: lists rows that would be deleted
npm run cleanup:simulator -- --confirm # Deletes rows where is_simulated = TRUE
```

---

## 2. Fingerprint Scanner Questions (All TBD)

| # | Question | Status | Why it matters |
|---|---|---|---|
| 1 | Which fingerprint scanner model and SDK will be used? | **TBD** | Determines driver/OS support and matching accuracy in godown conditions (dust, moisture, speed). |
| 2 | Can it enroll and identify **3 fingers per employee** (thumb, index, middle)? | **TBD (Hardware validation required)** | Any one of the 3 registered fingers must work for attendance and dispatch/return confirmation. |
| 3 | How does the scanner communicate with the web application? | **TBD** | Determines whether a browser API works directly or a local helper service is needed. |
| 4 | Does it support secure matching and storage of **protected templates** rather than raw images? | **TBD** | Required by Core Principle / privacy guidelines to protect employee biometric data. |
| 5 | Can a web page talk to the scanner directly, or is a small **local helper program** required on the connected PC/tablet? | **TBD (Hardware validation required)** | Directly affects hosting setup, entrance kiosk hardware choice, and godown phone/PC workflow. |

---

## 3. Kiosk & Environment Context (Owner Confirmed)

- **Office network & devices:** Wi-Fi covers the office. Staff use both phones and PCs.
- **Entrance attendance kiosk:** A **PC with the scanner** is an option for the entrance attendance kiosk (`pages/attendance-kiosk.html`).
- **Godown dispatch/return:** Godown and delivery staff operate primarily on phones/tablets (`360 px`–`768 px`).
- **Internet reliability:** Live offline failure handling during transactions is **TBD**.

---

## 4. Production Stack Status

- **Backend & Database:** Selected — **Node.js, Express, and PostgreSQL**.
- **Hosting service:** **TBD**.

---

## 5. Validation Checklist Before Implementing `SCANNER_MODE=device`

- [ ] Test candidate scanner model with multiple staff members (dry, dusty, and damp fingers).
- [ ] Verify 1:N identification speed (~20 employees × 3 fingers = up to 60 templates).
- [ ] Verify failed scan and disconnected cable behavior ("Not confirmed" with zero partial saves).
- [ ] Confirm browser-to-scanner bridge (direct vs. local helper daemon) on target OS/devices.
