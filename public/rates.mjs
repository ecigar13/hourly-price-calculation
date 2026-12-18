export const roomTypes = ['single', 'double'];

// Seeds the rate history; the manager edits live rates in the app.
export const defaultRates = {
  single: { one_hour: 100_000, first_hour: 100_000, additional_hour: 30_000 },
  double: { one_hour: 130_000, first_hour: 130_000, additional_hour: 40_000 },
};

export const rateFields = ['one_hour', 'first_hour', 'additional_hour'];
export const maxRate = 100_000_000;
export const isRoomType = (value) => roomTypes.includes(value);
export const isValidRate = (rate) => rate != null && rateFields.every((field) => {
  const value = rate[field];
  return Number.isInteger(value) && value >= 0 && value <= maxRate;
});

// For check-ins before the first recorded rate, use that earliest rate.
export function rateAt(rates, roomType, timeIn) {
  const options = rates
    .filter((rate) => rate.room_type === roomType)
    .sort((a, b) => (a.effective_from < b.effective_from ? -1 : a.effective_from > b.effective_from ? 1 : a.id - b.id));
  let chosen = options[0] ?? null;
  for (const rate of options) if (rate.effective_from <= timeIn) chosen = rate;
  return chosen;
}
