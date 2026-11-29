import { describe, expect, it } from 'vitest';
import { fileName, icsCalendar } from './calendar';

const now = new Date('2026-11-29T10:20:30.456Z');

describe('icsCalendar', () => {
	it('writes all-day events that end the next day, with CRLF line endings', () => {
		const ics = icsCalendar('Ann’s wishes', [{ uid: 'occasion-1', date: '2026-12-31', title: 'Ann: Birthday', url: 'https://wrappy.gift/lists/x' }], now);
		expect(ics.endsWith('\r\n')).toBe(true);
		const lines = ics.trimEnd().split('\r\n');
		expect(lines[0]).toBe('BEGIN:VCALENDAR');
		expect(lines).toContain('UID:occasion-1@wrappy.gift');
		expect(lines).toContain('DTSTAMP:20261129T102030Z');
		expect(lines).toContain('DTSTART;VALUE=DATE:20261231');
		expect(lines).toContain('DTEND;VALUE=DATE:20270101');
		expect(lines).toContain('SUMMARY:Ann: Birthday');
		expect(lines.at(-1)).toBe('END:VCALENDAR');
	});

	it('escapes text and folds long lines', () => {
		const ics = icsCalendar('x', [{ uid: 'u', date: '2026-01-01', title: 'Hats, scarves; gloves', description: `a\nb ${'é'.repeat(60)}` }], now);
		expect(ics).toContain('SUMMARY:Hats\\, scarves\\; gloves');
		for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
		// Unfolding gives the escaped text back.
		expect(ics.replace(/\r\n /g, '')).toContain(`DESCRIPTION:a\\nb ${'é'.repeat(60)}`);
	});

	it('makes a safe file name', () => {
		expect(fileName('Ann’s Birthday 2027!')).toBe('anns-birthday-2027');
		expect(fileName('🎁🎄')).toBe('wrappy');
	});
});
