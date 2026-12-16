# Staff Operating Guide — HP Gas Dealership Operations

> Simple step-by-step instructions for daily work. Keep this guide handy at the office desk and in the godown.

---

## Important Rules for Everyone

1. **No offline saving:** This website needs an active connection to save entries. If the internet or connection drops, the screen will show an error saying **nothing was saved**. **Do NOT assume it went through.** Write the entry in the paper register immediately and enter it once the connection is back.
2. **Never edit confirmed records directly:** Once a dispatch, return, or stock movement is confirmed, it cannot be overwritten. If you made a typing mistake, submit a **Correction request** (`Corrections`) so the Admin can approve it properly.
3. **Full and Empty cylinders are always separate:** Always check the **Full** (blue solid) and **Empty** (blue outline) labels before clicking confirm.

---

## 1. Admin (Owner)

**What you handle:** Staff accounts, approving manual attendance, accepting/editing/declining trip requests, approving corrections, checking daily reports, and planning next-day stock.

- **Morning & Staff Accounts:**
  - Go to **Staff** to add new employees, deactivate staff who left, or enroll up to 3 fingers per employee (**Finger enrollment**).
  - Check **Attendance** to approve or reject any manual attendance entries entered by office staff when the scanner failed.
  - If someone forgot to check out yesterday, enter their check-out time manually on **Attendance** with a short written reason (*recorded as "entered by admin"*).
- **Dispatch & Delivery Requests:**
  - Go to **Dispatch** to review delivery agents' **Add a Trip** requests (**Accept**, **Edit** quantities, or **Decline**).
  - **If a dispatch or return fingerprint scan fails at the godown:** After verifying in person, open **Dispatch** or **Return** and use **Confirm manually as Admin** with a written reason (logged in Audit Log).
- **Corrections & End of Day:**
  - Open **Corrections** to review pending requests side-by-side (**Original** vs **Requested**) and **Approve** or **Reject** them.
  - Open **Daily report** and **Agent performance** (select today's date) to verify Opening/Closing Full & Empty stock, physical count differences, **Dispatched on trips** vs **Net taken**, and any unresolved discrepancies.
  - Open **Stock planning** to enter tomorrow's pending cylinder orders and **Expected / Confirmed** plant arrivals.

---

## 2. Office Staff

**What you handle:** Helping with attendance when the scanner fails, checking your own attendance, viewing stock and trips, and reporting any mistake via Correction requests.

- **Attendance Kiosk & Scanner Failure:**
  - Normally, employees check in and out by scanning any of their 3 registered fingers on the **Attendance kiosk**.
  - **If the fingerprint scanner fails or is unavailable:** Open **Attendance**, pick the employee, enter the check-in time and reason, and save. It stays **Pending** (not counted in hours) until the **Admin** approves it.
- **Checking Stock & Reporting Mistakes:**
  - You can view **Stock balances**, **Stock ledger**, and **Delivery trips** (read-only) to cross-check numbers against office bookings.
  - If you spot a mistake in a confirmed trip, open **Corrections** and send a **Correction request** to the Admin with the correct number and reason.

---

## 3. Godown Manager

**What you handle:** Opening and closing physical stock counts, recording filling-plant deliveries, classifying damaged/missing cylinders, and reviewing delivery agent trip requests.

- **Start of Day & End of Day Physical Counts:**
  - Open **Physical count** (`stock-count.html`) first thing in the morning (**Opening count**) and before closing (**Closing count**).
  - Count actual **Full**, **Empty**, and **Damaged** cylinders on the godown floor and enter them. If the floor count differs from the system ledger balance, the screen flags a **Discrepancy** and shows each agent's numbers for the day so you can investigate before asking the Admin to approve an adjustment.
- **Filling Plant Loads (`Stock ledger`):**
  - When empties leave for refilling, record **`plant_empty_out`**.
  - When full cylinders arrive from the plant (`plant_full_receipt` or `plant_refill_return`), pick the matching open incoming shipment shown in the form (or **"No matching entry"** if none exists) so stock is never counted twice.
  - Classify any faulty or lost cylinders as **Damaged** or **Missing / Disputed** in **Stock ledger**.
- **Approving Delivery Agents (`Dispatch`):**
  - Open **Dispatch** to see trip requests sent by delivery agents.
  - Check their brought-back empties and undelivered full cylinders (for 2nd+ trips) and outgoing full count, then click **Accept**, **Edit** (if numbers need fixing), or **Decline**.
  - You can also start dispatches directly on **Dispatch** and record returns on **Return** with the agent's fingerprint.

---

## 4. Delivery Agent

**What you handle:** Daily check-in/out attendance, submitting your trip cylinder requests on your phone, and confirming dispatches/returns with your finger.

- **Attendance:** Scan your finger on the **Attendance kiosk** when starting and finishing work. You can check your own hours on **Attendance**.
- **Taking Cylinders (1st Trip of the Day):**
  1. Open **Trips** on your phone and tap **Add a Trip**.
  2. Enter **Cylinders that I have taken** (the full cylinders you are loading) and tap **Submit**.
  3. Wait for the **Godown Manager** or **Admin** to accept it in **Dispatch**. Stock changes only after they accept (or after fingerprint dispatch confirmation at the godown).
- **Coming Back & Starting Your 2nd+ Trip:**
  1. Return from your active trip before starting the next trip (only one open trip at a time).
  2. In **Trips -> Add a Trip**, enter:
     - **Empty cylinders I brought back**
     - **Full cylinders I brought back** (undelivered cylinders—these go back to godown full stock)
     - **Cylinders that I have taken** (for the next trip)
  3. Tap **Submit** so the Godown Manager or Admin can review and accept in **Dispatch**.
- **If the Godown Fingerprint Scanner Fails:**
  - Do not leave with cylinders unrecorded. Ask the **Admin** to confirm the dispatch or return manually with a reason, or if internet is down, wait while the godown writes it in the **paper book**.
- **Fixing a Mistake:** If a completed trip shows a wrong count, open **Corrections** to submit a correction request on your own trip.
