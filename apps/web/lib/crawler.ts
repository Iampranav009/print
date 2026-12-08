// Link-preview and search bots must still get the shop page (title, OG image); people scanning a QR skip it.
const BOT = /bot|crawler|spider|facebookexternalhit|whatsapp|slurp|embedly|preview|skypeuripreview|bingpreview|google-inspectiontool|discord|telegram|linkedin|pinterest|redditbot|vkshare|ia_archiver/i;

export function isCrawler(userAgent: string | null | undefined): boolean {
  return !userAgent || BOT.test(userAgent);
}
