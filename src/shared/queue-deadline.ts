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
  const deadline = new Date(now);
  deadline.setHours(hour, minute, 0, 0);
  if (day === 'morgen' || day === 'tomorrow') deadline.setDate(deadline.getDate() + 1);
  else if (!day && deadline.getTime() <= now.getTime()) deadline.setDate(deadline.getDate() + 1);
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
