// Languages offered in the studio. Any other language can be typed in too.
export const LANGUAGES = [
  // Most used here
  ['English', 'English'],
  ['Hinglish', 'Hindi in English letters'],
  ['Hindi', 'हिन्दी'],
  ['Odia', 'ଓଡ଼ିଆ'],
  // India
  ['Bengali', 'বাংলা'],
  ['Tamil', 'தமிழ்'],
  ['Telugu', 'తెలుగు'],
  ['Kannada', 'ಕನ್ನಡ'],
  ['Malayalam', 'മലയാളം'],
  ['Marathi', 'मराठी'],
  ['Gujarati', 'ગુજરાતી'],
  ['Punjabi', 'ਪੰਜਾਬੀ'],
  ['Urdu', 'اردو'],
  ['Assamese', 'অসমীয়া'],
  ['Nepali', 'नेपाली'],
  ['Bhojpuri', 'भोजपुरी'],
  ['Maithili', 'मैथिली'],
  ['Konkani', 'कोंकणी'],
  ['Sindhi', 'سنڌي'],
  ['Kashmiri', 'कॉशुर'],
  ['Santali', 'ᱥᱟᱱᱛᱟᱲᱤ'],
  ['Sanskrit', 'संस्कृतम्'],
  // Elsewhere
  ['Arabic', 'العربية'],
  ['Persian', 'فارسی'],
  ['Hebrew', 'עברית'],
  ['Turkish', 'Türkçe'],
  ['Spanish', 'Español'],
  ['Portuguese', 'Português'],
  ['French', 'Français'],
  ['German', 'Deutsch'],
  ['Italian', 'Italiano'],
  ['Dutch', 'Nederlands'],
  ['Polish', 'Polski'],
  ['Ukrainian', 'Українська'],
  ['Russian', 'Русский'],
  ['Greek', 'Ελληνικά'],
  ['Swedish', 'Svenska'],
  ['Indonesian', 'Bahasa Indonesia'],
  ['Malay', 'Bahasa Melayu'],
  ['Filipino', 'Filipino'],
  ['Vietnamese', 'Tiếng Việt'],
  ['Thai', 'ไทย'],
  ['Chinese (Simplified)', '简体中文'],
  ['Chinese (Traditional)', '繁體中文'],
  ['Japanese', '日本語'],
  ['Korean', '한국어'],
  ['Swahili', 'Kiswahili'],
  ['Sinhala', 'සිංහල'],
].map(([name, native]) => ({ name, native }));

const known = new Map(LANGUAGES.map((l) => [l.name.toLowerCase(), l.name]));

/** A language name from the list, or any other name that looks like one. */
export function cleanLanguage(value, fallback = 'English') {
  const raw = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (!raw) return fallback;
  if (known.has(raw.toLowerCase())) return known.get(raw.toLowerCase());
  if (raw.length > 40 || !/^[\p{L}\p{M}\p{N} ()\-.,'’/]+$/u.test(raw)) return null;
  return raw;
}
