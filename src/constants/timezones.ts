export interface TimezoneOption {
  value: string;
  label: string;
  gmt: string;
}

export const TIMEZONE_OPTIONS: TimezoneOption[] = [
  { value: 'Africa/Cairo', label: 'Cairo (UTC+2)', gmt: 'UTC+2' },
  { value: 'Asia/Riyadh', label: 'Riyadh / Gulf (UTC+3)', gmt: 'UTC+3' },
  { value: 'Asia/Dubai', label: 'Dubai (UTC+4)', gmt: 'UTC+4' },
  { value: 'Europe/London', label: 'London (UTC+1 / BST)', gmt: 'UTC+1' },
  { value: 'Europe/Berlin', label: 'Berlin / Paris (UTC+2 / CEST)', gmt: 'UTC+2' },
  { value: 'Europe/Istanbul', label: 'Istanbul (UTC+3)', gmt: 'UTC+3' },
  { value: 'Asia/Kolkata', label: 'India / Kolkata (UTC+5:30)', gmt: 'UTC+5:30' },
  { value: 'Asia/Singapore', label: 'Singapore (UTC+8)', gmt: 'UTC+8' },
  { value: 'Asia/Tokyo', label: 'Tokyo / Seoul (UTC+9)', gmt: 'UTC+9' },
  { value: 'America/New_York', label: 'New York (UTC-4 / EDT)', gmt: 'UTC-4' },
  { value: 'America/Chicago', label: 'Chicago (UTC-5 / CDT)', gmt: 'UTC-5' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (UTC-7 / PDT)', gmt: 'UTC-7' },
  { value: 'UTC', label: 'Universal Time (UTC+0)', gmt: 'UTC+0' },
];
