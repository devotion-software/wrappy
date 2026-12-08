/**
 * Exports the PWA / home-screen / notification icons in static/icons from the Wrappy
 * icon SVGs in scripts/icons (copied from devotion-assets/wrappy). Run with
 * `bun scripts/make-icons.ts` after replacing those SVGs.
 */
import sharp from 'sharp';

const icons: { file: string; svg: string; size: number; flatten?: string }[] = [
	{ file: 'icon-192.png', svg: 'wrappy-light.svg', size: 192 },
	{ file: 'icon-512.png', svg: 'wrappy-light.svg', size: 512 },
	{ file: 'icon-maskable-512.png', svg: 'wrappy-pwa-maskable.svg', size: 512 },
	// iOS rounds the corners itself and shows transparency as black, so this one is opaque.
	{ file: 'apple-touch-icon.png', svg: 'wrappy-ios-light.svg', size: 180, flatten: '#FDF1DC' },
	// Android shows only the badge's shape, in white.
	{ file: 'badge-96.png', svg: 'wrappy-notification.svg', size: 96 }
];

for (const i of icons) {
	// The SVGs are 1024px; render at four times the target size, then scale down.
	let img = sharp(`scripts/icons/${i.svg}`, { density: (72 * i.size * 4) / 1024 }).resize(i.size, i.size);
	if (i.flatten) img = img.flatten({ background: i.flatten });
	await img.png({ compressionLevel: 9 }).toFile(`static/icons/${i.file}`);
	console.log(`static/icons/${i.file}`);
}
