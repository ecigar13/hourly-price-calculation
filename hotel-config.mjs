import { defaultRates } from './public/rates.mjs';

// Increment the revision whenever you change rooms or rates in a release.
export const hotelConfig = {
  revision: 1,
  rooms: [
    { number: '302', room_type: 'double' },
    { number: '402', room_type: 'double' },
  ],
  hourly: defaultRates,
  night: {
    // Add single or double cards with nightly, early_hour and late_hour amounts in VND.
  },
};
