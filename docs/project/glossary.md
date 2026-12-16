# Glossary

Standard hotel terms used in this project, and where each one appears in the app.

| Term | Meaning | In the app |
| --- | --- | --- |
| Hourly rate (day-use) | Selling a room by the hour instead of by the night. | All pricing. |
| Rate card | The list of room rates and pricing rules. | `public/pricing.mjs` and the pricing functions in `supabase/schema.sql`. |
| Room type | Category of room that sets its rate: **single** or **double**. | `room_type`; rooms 302 and 402 default to double. |
| One-hour rate | Charge for a stay of exactly one billed hour. | 100,000 VND single / 130,000 VND double. |
| First-hour rate | Charge for the first hour of a stay longer than one billed hour. | 100,000 VND single / 130,000 VND double. |
| Additional-hour rate | Charge for each billed hour after the first. | 30,000 VND single / 40,000 VND double. |
| Grace period | Minutes past a full hour allowed before another hour is billed. | 14 minutes. |
| Billed hours | Hours charged after applying the grace period. | `billed_hours`. |
| Room charge | Billed hours priced from the rate card. | `room_price`. |
| Incidentals | Extra charges posted to a stay: minibar, drinks, other surcharges. | `surcharge`. |
| Folio total | Room charge plus incidentals; the amount to collect at check-out. | `total_price`. |
| Check-in / check-out | Arrival and departure times of a stay. | `time_in` / `time_out`, **Check in now** / **Check out now**. |
| In-house guest (open stay) | Checked in, not yet checked out; no folio total yet. | A stay with no `time_out`. |
| Front desk / front-desk agent | Staff who check guests in and out. | Signed-in Supabase account. |
| Rate override | Manually changing the default room type (and so the rate) for a stay. | Room type selector. |
| Audit trail | Record of when saved times were changed. | `time_in_edited_at` / `time_out_edited_at`. |
| Overnight rate | Fixed price for a stay through the night. | Not implemented. |
| Weekend rate | Different rate for Saturday and Sunday nights. | Not implemented. |
| Check-in / check-out cutoff | Clock time (here around 12:00 noon) after which a different charge applies. | Not implemented. |
| Stay log | The record of all stays (formerly a spreadsheet tab). | The `hourly_stays` table and **Saved stays** list. |
| VND | Vietnamese dong, the currency of all amounts; whole numbers only. | All prices. |
