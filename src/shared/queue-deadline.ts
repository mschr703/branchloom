function commandText(text: string) {
  return text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/^hey\b,? ?/, '')
    .replace(/^(?:bitte|please) /, '').replace(/[.!]$/, '').trim();
}

/** Match only a complete request for a supported duration. The clock starts on confirmation. */
export function queueDurationHours(text: string): 1 | 4 | 8 | null {
  const command = commandText(text);
  const match = command.match(/^arbeite (?:bitte )?(?:für )?(?:(eine|1) stunde|(vier|acht|4|8) stunden|([148]) ?h)(?: lang)?(?: weiter)?$/)
    ?? command.match(/^(?:work|keep working|continue working) (?:for )?(?:(an|one|1) hour|(four|eight|4|8) hours|([148]) ?h)$/);
  if (!match) return null;
  const amount = match[1] ?? match[2] ?? match[3];
  if (amount === 'vier' || amount === 'four' || amount === '4') return 4;
  if (amount === 'acht' || amount === 'eight' || amount === '8') return 8;
  return 1;
}

/** Keep explicit work-until commands local, including invalid times that need a correction. */
export function isQueueTimeCommand(text: string) {
  return /^(?:arbeite bis|work until)\b/.test(commandText(text)) || queueDurationHours(text) !== null;
}

/** Date chooses the first occurrence of a repeated local time and shifts missing times forward. */
function localDeadline(now: Date, hour: number, minute: number, daysAhead: number) {
  const year = now.getFullYear(), month = now.getMonth(), date = now.getDate() + daysAhead;
  const wallTime = Date.UTC(year, month, date, hour, minute);
  const matches = (time: Date) => Date.UTC(time.getFullYear(), time.getMonth(), time.getDate(),
    time.getHours(), time.getMinutes()) === wallTime;
  const first = new Date(year, month, date, hour, minute);
  if (!matches(first)) return undefined;
  if (first > now) return first;
  // A rollback can repeat a clock time by a different interval than one hour.
  const offsetChange = new Date(year, month, date + 1).getTimezoneOffset() - first.getTimezoneOffset();
  if (offsetChange > 0) {
    const second = new Date(first.getTime() + offsetChange * 60_000);
    if (matches(second)) return second;
  }
  return first;
}

/** Interpret a short local-time request without granting any agent permission. */
export function parseQueueDeadline(text: string, now = new Date()): string {
  const command = commandText(text);
  const match = command.match(/^(?:(?:arbeite )?bis )?(?:(heute|morgen) )?(\d{1,2})(?::(\d{2}))?(?: ?uhr)?$/)
    ?? command.match(/^(?:work )?until (?:(today|tomorrow) )?(\d{1,2})(?::(\d{2}))?$/);
  if (!match) throw new Error('Use a time such as “bis 20 Uhr” or “bis morgen 08:30 Uhr”.');
  const [, day, hourText, minuteText] = match;
  const hour = Number(hourText);
  const minute = Number(minuteText ?? '0');
  if (hour > 23 || minute > 59) throw new Error('Enter a valid time between 00:00 and 23:59.');
  const tomorrow = day === 'morgen' || day === 'tomorrow';
  let deadline = localDeadline(now, hour, minute, tomorrow ? 1 : 0);
  const clockPassed = hour * 60 + minute <= now.getHours() * 60 + now.getMinutes();
  if (!day && clockPassed && (!deadline || deadline <= now)) deadline = localDeadline(now, hour, minute, 1);
  if (!deadline) throw new Error('This local time does not exist on the selected day. Choose another time.');
  const remaining = deadline.getTime() - now.getTime();
  if (remaining < 1_000 || remaining > 24 * 60 * 60 * 1_000)
    throw new Error('The deadline must be within the next 24 hours.');
  return deadline.toISOString();
}

export function validateQueueDeadline(value: string, now = Date.now()): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== value
    || timestamp - now < 1_000 || timestamp - now > 24 * 60 * 60 * 1_000)
    throw new Error('The reviewed deadline must be within the next 24 hours.');
  return value;
}
