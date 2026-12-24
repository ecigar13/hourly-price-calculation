export const roomTypes = ['single', 'double'];

// Baseline hourly card and legacy migration fallback; deployed rates are in hotel-config.mjs.
export const defaultRates = {
  single: { one_hour: 100_000, first_hour: 100_000, additional_hour: 30_000 },
  double: { one_hour: 130_000, first_hour: 130_000, additional_hour: 40_000 },
};

export const rateFields = ['one_hour', 'first_hour', 'additional_hour'];
export const nightRateFields = ['nightly', 'early_hour', 'late_hour'];
export const maxRate = 100_000_000;
export const isRoomType = (value) => roomTypes.includes(value);
export const isPricingMode = (mode) => mode === 'hourly' || mode === 'night';
export const isRateAmount = (value) => Number.isInteger(value) && value >= 0 && value <= maxRate;
export const isValidRate = (rate, fields = rateFields) => rate != null && fields.every((field) => isRateAmount(rate[field]));

// For check-ins before the first recorded rate, use that earliest rate.
export function rateAt(rates, roomType, timeIn, mode = 'hourly') {
  const options = rates
    .filter((rate) => rate.room_type === roomType && (rate.pricing_mode ?? 'hourly') === mode)
    .sort((a, b) => (a.effective_from < b.effective_from ? -1 : a.effective_from > b.effective_from ? 1 : a.id - b.id));
  let chosen = options[0] ?? null;
  for (const rate of options) if (rate.effective_from <= timeIn) chosen = rate;
  return chosen;
}
