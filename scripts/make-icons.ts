/**
 * Regenerates the PWA / home-screen icons in static/icons from the Wrappy icon
 * (a gift in a ring, with a heart on top). Run with `bun scripts/make-icons.ts`
 * after changing the icon.
 */
import sharp from 'sharp';

const BG = '#FDF1DC';
const INK = '#B06F00';
const HEART = '#E0445A';
const HEART_PATH = 'M12 21C4 15.5 1 11 3 7C4.6 3.8 9 3.4 12 7C15 3.4 19.4 3.8 21 7C23 11 20 15.5 12 21Z';

/** The ring, heart and gift, drawn in a 120 × 120 space. */
function mark(ink: string, heart: string, halo: string): string {
	return `<circle cx="60" cy="66" r="28" fill="none" stroke="${ink}" stroke-width="8"/>
	<path transform="translate(45.3 20.4) scale(1.222)" d="${HEART_PATH}" fill="${heart}" stroke="${halo}" stroke-width="3.3" paint-order="stroke"/>
	<g fill="none" stroke="${ink}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
		<rect x="46" y="57" width="28" height="8" rx="2"/><rect x="48" y="65" width="24" height="15" rx="2"/>
		<path d="M60 57V80"/><path d="M60 56C57 49 50 50 53 55Z"/><path d="M60 56C63 49 70 50 67 55Z"/>
	</g>`;
}

/**
 * The icon at `size` px. `zoom` shrinks the mark towards the centre (1 = as designed);
 * `rounded` gives the tile its rounded corners, otherwise it fills the square.
 */
function svg(size: number, zoom: number, rounded: boolean): string {
	const pad = (120 / zoom - 120) / 2;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${-pad} ${-pad} ${120 + 2 * pad} ${120 + 2 * pad}">
	<rect x="${-pad}" y="${-pad}" width="${120 + 2 * pad}" height="${120 + 2 * pad}" rx="${rounded ? 28 / zoom : 0}" fill="${BG}"/>
	${mark(INK, HEART, BG)}
</svg>`;
}

/** Notification badge: white on transparent; Android shows only its shape. */
function badge(size: number): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="20 22 80 80">
	<defs><mask id="gap" maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120">
		<rect width="120" height="120" fill="#fff"/>
		<path transform="translate(45.3 20.4) scale(1.222)" d="${HEART_PATH}" fill="#000" stroke="#000" stroke-width="3.3"/>
	</mask></defs>
	<g mask="url(#gap)">${mark('#fff', 'none', 'none')}</g>
	<path transform="translate(45.3 20.4) scale(1.222)" d="${HEART_PATH}" fill="#fff"/>
</svg>`;
}

const icons: { file: string; svg: string }[] = [
	{ file: 'icon-192.png', svg: svg(192, 1, true) },
	{ file: 'icon-512.png', svg: svg(512, 1, true) },
	// Maskable icons are cropped to a circle or squircle: keep the mark in the safe zone.
	{ file: 'icon-maskable-512.png', svg: svg(512, 0.8, false) },
	// iOS rounds the corners itself.
	{ file: 'apple-touch-icon.png', svg: svg(180, 1, false) },
	{ file: 'badge-96.png', svg: badge(96) }
];

for (const i of icons) {
	await sharp(Buffer.from(i.svg)).png().toFile(`static/icons/${i.file}`);
	console.log(`static/icons/${i.file}`);
}
