/**
 * iCalendar (.ics) files for "Add to calendar": all-day events for list dates, occasions and
 * Secret Santa swaps. Each event keeps the same UID, so importing again updates it rather than
 * adding a copy.
 */

export interface CalendarEvent {
	/** Stable per event, e.g. an occasion id. */
	uid: string;
	/** 'YYYY-MM-DD'. */
	date: string;
	title: string;
	description?: string;
	url?: string;
}

/** Escape text for an iCalendar value. */
function text(v: string): string {
	return v.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Fold lines longer than 75 bytes, as the format requires (continuations start with a space). */
function fold(line: string): string {
	const bytes = new TextEncoder().encode(line);
	if (bytes.length <= 75) return line;
	const out: string[] = [];
	let current = '';
	let size = 0;
	for (const ch of line) {
		const n = new TextEncoder().encode(ch).length;
		if (size + n > (out.length ? 74 : 75)) {
			out.push(current);
			current = '';
			size = 0;
		}
		current += ch;
		size += n;
	}
	out.push(current);
	return out.join('\r\n ');
}

const day = (iso: string) => iso.replaceAll('-', '');

/** The day after, for an all-day event's (exclusive) end. */
function nextDay(iso: string): string {
	const d = new Date(`${iso}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + 1);
	return d.toISOString().slice(0, 10);
}

export function icsCalendar(name: string, events: CalendarEvent[], now = new Date()): string {
	const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
	const lines = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Wrappy//Wrappy//EN',
		'CALSCALE:GREGORIAN',
		'METHOD:PUBLISH',
		`X-WR-CALNAME:${text(name)}`
	];
	for (const e of events) {
		lines.push(
			'BEGIN:VEVENT',
			`UID:${e.uid}@wrappy.gift`,
			`DTSTAMP:${stamp}`,
			`DTSTART;VALUE=DATE:${day(e.date)}`,
			`DTEND;VALUE=DATE:${day(nextDay(e.date))}`,
			`SUMMARY:${text(e.title)}`,
			...(e.description ? [`DESCRIPTION:${text(e.description)}`] : []),
			...(e.url ? [`URL:${e.url}`] : []),
			'TRANSP:TRANSPARENT',
			'END:VEVENT'
		);
	}
	lines.push('END:VCALENDAR');
	return lines.map(fold).join('\r\n') + '\r\n';
}

/** A filename-safe version of a title, for the download. */
export function fileName(title: string): string {
	return (
		title
			.normalize('NFKD')
			.replace(/[^\w\s-]/g, '')
			.trim()
			.replace(/\s+/g, '-')
			.toLowerCase()
			.slice(0, 60) || 'wrappy'
	);
}

export function icsResponse(body: string, name: string): Response {
	return new Response(body, {
		headers: {
			'content-type': 'text/calendar; charset=utf-8',
			'content-disposition': `attachment; filename="${fileName(name)}.ics"`,
			'cache-control': 'no-store'
		}
	});
}
