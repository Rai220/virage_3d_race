// This value is displayed on other devices and on the public leaderboard.
export function validPilot(name) {
  return typeof name === 'string' && name === name.normalize('NFKC').trim().replace(/ +/g, ' ') &&
    /^[\p{L}\p{N} ._-]{1,16}$/u.test(name) && /\p{L}/u.test(name) &&
    (name.match(/\p{N}/gu) || []).length <= 6
}
