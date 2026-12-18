import { AppError } from './i18n.mjs';
import { isValidRate, nightRateFields } from './rates.mjs';

export const graceMinutes = 14;
export const maxSurcharge = 2_147_483_647;
const hour = 3_600_000;
const day = 24 * hour;
const vietnamOffset = 7 * hour;

export function priceStay(timeIn, timeOut, rate, surcharge, agreedTotal = null, { mode = 'hourly', overrides = {} } = {}) {
  const night = mode === 'night';
  if (night && !rate) throw new AppError('NIGHT_RATE_REQUIRED');
  if (!isValidRate(rate, night ? nightRateFields : undefined)) throw new AppError('BAD_RATE');
  if (!Number.isInteger(surcharge) || surcharge < 0 || surcharge > maxSurcharge) throw new AppError('BAD_SURCHARGE');

  const start = Date.parse(timeIn);
  if (!Number.isFinite(start)) throw new AppError('BAD_CHECKIN');
  if (timeOut === null) return null;
  const end = Date.parse(timeOut);
  if (!Number.isFinite(end)) throw new AppError('BAD_CHECKOUT');
  if (end < start) throw new AppError('CHECKOUT_BEFORE_CHECKIN');

  let units;
  let roomPrice;
  if (night) {
    const arrivalDay = Math.floor((start + vietnamOffset) / day);
    const departureDay = Math.floor((end + vietnamOffset) / day);
    const nights = Math.max(1, departureDay - arrivalDay);
    const noon = arrivalDay * day + 12 * hour - vietnamOffset;
    const earlyHours = Math.max(0, Math.ceil((noon - start) / hour));
    const lateHours = Math.max(0, Math.ceil((end - (noon + nights * day)) / hour));
    const nightly = overrides.nightly ?? rate.nightly;
    const early = overrides.early_hour ?? rate.early_hour;
    const late = overrides.late_hour ?? rate.late_hour;
    if (!isValidRate({ nightly, early_hour: early, late_hour: late }, nightRateFields)) throw new AppError('BAD_RATE');
    units = { nights, earlyHours, lateHours };
    roomPrice = nights * nightly + earlyHours * early + lateHours * late;
  } else {
    const duration = end - start;
    const hours = Math.floor(duration / hour) + Number(duration % hour > graceMinutes * 60_000);
    units = { hours };
    roomPrice = hours === 0 ? 0 : hours === 1 ? rate.one_hour : rate.first_hour + (hours - 1) * rate.additional_hour;
  }
  const calculatedTotal = roomPrice + surcharge;
  return { ...units, roomPrice, calculatedTotal, total: agreedTotal ?? calculatedTotal };
}
