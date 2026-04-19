/**
 * isBusinessHours()
 * Checks if the current time is within calling hours (9am-2pm) for a timezone.
 */
function isBusinessHours(timezone = 'America/New_York') {
  try {
    const now = new Date();
    const options = { timeZone: timezone, hour: 'numeric', hour12: false };
    const hourStr = new Intl.DateTimeFormat('en-US', options).format(now);
    const hour = parseInt(hourStr, 10);

    const dayOptions = { timeZone: timezone, weekday: 'short' };
    const day = new Intl.DateTimeFormat('en-US', dayOptions).format(now);

    if (day === 'Sat' || day === 'Sun') return false;

    return hour >= 9 && hour < 14;
  } catch (err) {
    console.error('[BusinessHours] Invalid timezone:', timezone, err.message);
    return true;
  }
}

module.exports = { isBusinessHours };
