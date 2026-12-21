// A class is a chassis model. Speed, drive, gyro and tuning are individual.
export function sameClass(cars) {
  if (!Array.isArray(cars) || cars.length < 1 || cars.length > 6) return false
  const model = cars[0]?.model
  if (model !== 'ldrc' && model !== 'wltoys') return false
  for (const car of cars) if (car?.model !== model) return false
  return true
}
