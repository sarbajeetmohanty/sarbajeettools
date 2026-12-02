// The two platforms the product writes for, and what is different about each.
export const PLATFORMS = ['Instagram Reels', 'YouTube Shorts'];

/** 'all' (both platforms) or one platform. Anything else becomes 'all'. */
export const cleanScope = (value) => (PLATFORMS.includes(value) ? value : 'all');

/** SQL that keeps rows made for this platform or for both. */
export const forPlatform = (platform) => (PLATFORMS.includes(platform) ? { sql: `AND platform IN ('all', ?)`, args: [platform] } : { sql: '', args: [] });

const NOTES = {
  'Instagram Reels': 'Instagram Reels notes: people are in a swipe feed and the first 3 seconds decide whether it spreads; the hook is the first spoken line plus bold on-screen text; shares and saves count for more than likes; the video should work with captions and sound off.',
  'YouTube Shorts': 'YouTube Shorts notes: people see a "viewed or swiped away" choice, so the first 1 to 2 seconds must show what the video is about; keep it tight, with a payoff that makes people stay to the end or watch again; the title and a pinned comment can carry the hook too.',
};
export const platformNote = (platform) => NOTES[platform] || '';
