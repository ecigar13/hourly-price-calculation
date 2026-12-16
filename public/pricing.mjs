import { AppError } from './i18n.mjs';

export const graceMinutes = 14;
export const roomTypes = ['single', 'double'];
// Starting rate card from the spreadsheet; the manager can change rates in the app.
export const defaultRates = {
  single: { one_hour: 100_000, first_hour: 100_000, additional_hour: 30_000 },
  double: { one_hour: 130_000, first_hour: 130_000, additional_hour: 40_000 },
};
export const maxSurcharge = 2_147_483_647;
export const maxRate = 100_000_000;
export const isRoomType = (value) => roomTypes.includes(value);

// The rate that applies to a stay is the latest one that took effect at or before check-in.
// Rates that took effect later never change an existing stay.
export function rateAt(rates, roomType, timeIn) {
  const options = rates
    .filter((rate) => rate.room_type === roomType)
    .sort((a, b) => (a.effective_from < b.effective_from ? -1 : a.effective_from > b.effective_from ? 1 : a.id - b.id));
  let chosen = options[0] ?? null;
  for (const rate of options) if (rate.effective_from <= timeIn) chosen = rate;
  return chosen;
}

const validRate = (rate) => Boolean(rate) && [rate.one_hour, rate.first_hour, rate.additional_hour]
  .every((value) => Number.isInteger(value) && value >= 0 && value <= maxRate);

export function priceStay(timeIn, timeOut, rate, surcharge) {
  if (!validRate(rate)) throw new AppError('BAD_RATE');
  if (!Number.isInteger(surcharge) || surcharge < 0 || surcharge > maxSurcharge) throw new AppError('BAD_SURCHARGE');

  const start = Date.parse(timeIn);
  if (!Number.isFinite(start)) throw new AppError('BAD_CHECKIN');
  if (timeOut === null) return null;
  const end = Date.parse(timeOut);
  if (!Number.isFinite(end)) throw new AppError('BAD_CHECKOUT');
  if (end < start) throw new AppError('CHECKOUT_BEFORE_CHECKIN');

  const duration = end - start;
  const hours = Math.floor(duration / 3_600_000) + Number(duration % 3_600_000 > graceMinutes * 60_000);
  const roomPrice = hours === 0 ? 0 : hours === 1 ? rate.one_hour
    : rate.first_hour + (hours - 1) * rate.additional_hour;
  return { hours, roomPrice, total: roomPrice + surcharge };
}
