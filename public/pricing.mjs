export const graceMinutes = 14;
export const rates = {
  single: { oneHour: 100_000, firstHour: 100_000, additionalHour: 30_000 },
  double: { oneHour: 130_000, firstHour: 130_000, additionalHour: 40_000 },
};

export const maxSurcharge = 2_147_483_647;
export const roomTypeFor = (room) => ['302', '402'].includes(room.trim()) ? 'double' : 'single';

export function priceStay(timeIn, timeOut, roomType, surcharge) {
  const rate = Object.hasOwn(rates, roomType) && rates[roomType];
  if (!rate) throw new Error('Choose a valid room type.');
  if (!Number.isInteger(surcharge) || surcharge < 0 || surcharge > maxSurcharge) {
    throw new Error('Enter a non-negative whole VND surcharge (maximum 2,147,483,647).');
  }

  const start = Date.parse(timeIn);
  if (!Number.isFinite(start)) throw new Error('Enter a valid check-in date and time.');
  if (timeOut === null) return null;
  const end = Date.parse(timeOut);
  if (!Number.isFinite(end)) throw new Error('Enter a valid checkout date and time.');
  if (end < start) throw new Error('Checkout cannot be before check-in. For stays past midnight, select the next date.');

  const duration = end - start;
  const hours = Math.floor(duration / 3_600_000) + Number(duration % 3_600_000 > graceMinutes * 60_000);
  const roomPrice = hours === 0 ? 0 : hours === 1 ? rate.oneHour
    : rate.firstHour + (hours - 1) * rate.additionalHour;
  return { hours, roomPrice, total: roomPrice + surcharge };
}
