// Hours for shops that OpenStreetMap has no hours for, keyed by OpenStreetMap id.
// Used only while OpenStreetMap's own listing is empty. These don't update themselves.
const kidstuffChatswood = {
  // Standard week from the store page. 31 December uses the centre's own closing time, which is earlier.
  hours: 'Mo,Su 10:00-17:00; Tu,We,Fr 09:30-18:00; Th 09:30-20:00; Sa 09:00-18:00; 2026 Dec 31 09:30-18:00',
  source: 'Westfield’s website',
  checked: '2026-12-31',
};

export const EXTRA_HOURS = {
  // Two map entries inside Westfield Chatswood, which lists a single Kidstuff.
  N6569423589: kidstuffChatswood,
  N14079828068: kidstuffChatswood,
};
