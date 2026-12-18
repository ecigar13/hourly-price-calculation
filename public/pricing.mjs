import { AppError } from './i18n.mjs';
import { isValidRate } from './rates.mjs';

export const graceMinutes = 14;
export const maxSurcharge = 2_147_483_647;

export function priceStay(timeIn, timeOut, rate, surcharge, agreedTotal = null) {
  if (!isValidRate(rate)) throw new AppError('BAD_RATE');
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
  const calculatedTotal = roomPrice + surcharge;
  return { hours, roomPrice, calculatedTotal, total: agreedTotal ?? calculatedTotal };
}
