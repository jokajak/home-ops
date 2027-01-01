// Everything that decides what the wall looks like, as plain functions from
// data to HTML text. No DOM in here, so `node --test` can check it.

/** The colors in the order they sit on the wall, each with the dot that stands for it. */
export const FAMILIES = [
	['Red', '#d0262f'],
	['Orange', '#f07a1e'],
	['Yellow', '#f4cf1d'],
	['Green', '#2c9f47'],
	['Teal', '#12a5a0'],
	['Blue', '#1f63d1'],
	['Purple', '#7a3fb8'],
	['Pink', '#ee7fb0'],
	['Brown', '#80532f'],
	['White', '#f7f6f2'],
	['Grey', '#8d9196'],
	['Black', '#1c1c1e'],
	['Clear', '#dfe9ee'],
	['Multicolor', null],
	['No color set', null],
];
const ORDER = new Map(FAMILIES.map(([name], i) => [name, i]));
const text = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const grams = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

const esc = (s) =>
	String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** '#RRGGBB' and opacity from Spoolman's 6 or 8 digit code, or null. */
export function parse(hex) {
	const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex ?? '');
	return m && { hex: `#${m[1].toLowerCase()}`, alpha: m[2] ? parseInt(m[2], 16) / 255 : 1 };
}

/**
 * Lightness, strength and hue the way the eye sees them (OKLCH). Plain HSL
 * calls a pale beige "orange" and a dark navy as bright as a yellow.
 */
export function oklch(hex) {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const v = parseInt(hex.slice(i, i + 2), 16) / 255;
		return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	});
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	return {
		l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		c: Math.hypot(A, B),
		h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
	};
}

/** The name most people would give one color code. */
export function family(code) {
	const color = parse(code);
	if (!color) return 'No color set';
	if (color.alpha < 0.5) return 'Clear';
	const { l, c, h } = oklch(color.hex);
	if (l < 0.25 || (l < 0.35 && c < 0.03)) return 'Black';
	if (l > 0.88 && c < 0.05) return 'White';
	const warm = h >= 30 && h < 100;
	if (c < (warm ? 0.025 : 0.037)) return 'Grey';
	if (warm && (c < 0.08 || (l < 0.57 && c < 0.15))) return 'Brown';
	if (h >= 335 || h < 20) return l > 0.63 || c > 0.22 ? 'Pink' : h >= 335 && l < 0.5 ? 'Purple' : 'Red';
	if (h < 40 && l > 0.72) return 'Pink';
	if (h < 36) return 'Red';
	if (h < 78) return 'Orange';
	if (h < 113) return 'Yellow';
	if (h < 166) return 'Green';
	if (h < 212) return 'Teal';
	if (h < 282) return 'Blue';
	return 'Purple';
}

/** Where a spool sits on the wall, and every color you'd find it under. */
export function colorsOf(spool) {
	const found = [...new Set(spool.colors.filter(parse).map(family))];
	if (!found.length) return { color: 'No color set', finds: ['No color set'] };
	const multi = spool.colors.filter(parse).length > 1;
	return multi ? { color: 'Multicolor', finds: ['Multicolor', ...found] } : { color: found[0], finds: found };
}

/** 0 to 1 over the spools with a known weight, or null when there are none. */
export function level(spools) {
	const known = spools.filter((s) => s.remaining != null && s.full);
	if (!known.length) return null;
	const sum = (key) => known.reduce((n, s) => n + s[key], 0);
	return Math.min(1, Math.max(0, sum('remaining') / sum('full')));
}

const left = (spools) => spools.reduce((n, s) => n + (s.remaining ?? 0), 0);

export const weight = (spools) => {
	const known = spools.filter((s) => s.remaining != null);
	if (!known.length) return 'no weight set';
	const sum = left(known);
	if (known.length < spools.length) return `${grams.format(sum)} g known`;
	return sum < 0.5 ? 'empty' : `${grams.format(sum)} g`;
};

export const total = (spools) => {
	const sum = left(spools);
	return sum < 1000 ? `${grams.format(sum)} g` : `${(sum / 1000).toFixed(1)} kg`;
};

export const count = (n) => `${n} ${n === 1 ? 'spool' : 'spools'}`;

/**
 * The spools left after the filters, as groups on the wall. One drawing stands
 * for every spool of a filament in its group; archived spools get their own.
 */
export function arrange(spools, { by = 'location', color = '', search = '', archived = false } = {}) {
	const words = search.toLowerCase().split(/\s+/).filter(Boolean);
	const groups = new Map();
	for (const s of spools) {
		if (s.archived && !archived) continue;
		const { color: own, finds } = colorsOf(s);
		if (color && !finds.includes(color)) continue;
		const hay = [s.name, s.vendor, s.material, s.location, ...finds, `#${s.id}`].join(' ').toLowerCase();
		if (!words.every((w) => hay.includes(w))) continue;
		const value = by === 'color' ? own : s[by];
		if (!groups.has(value)) groups.set(value, new Map());
		const group = groups.get(value);
		const key = `${s.filament ?? `spool ${s.id}`} ${s.archived}`;
		if (!group.has(key)) {
			const first = parse(s.colors.find(parse));
			group.set(key, { ...s, ...(first ? oklch(first.hex) : { l: 0, h: 0 }), key: `${value} ${key}`, color: own, spools: [] });
		}
		group.get(key).spools.push(s);
	}
	const byName = ([a], [b]) => (by === 'color' ? ORDER.get(a) - ORDER.get(b) : !a - !b || text.compare(a, b));
	const byColor = (a, b) =>
		a.archived - b.archived || ORDER.get(a.color) - ORDER.get(b.color) || b.l - a.l || a.h - b.h || a.id - b.id;
	return [...groups].sort(byName).map(([value, group]) => {
		const filaments = [...group.values()].sort(byColor);
		// The one you'd want to finish first is on top.
		for (const f of filaments) f.spools.sort((a, b) => (a.remaining ?? Infinity) - (b.remaining ?? Infinity) || a.id - b.id);
		return { name: value || `No ${by}`, filaments };
	});
}

/** Where the rest of a filament's spools are, as "2 in Shelf A, 1 with no location". */
export function elsewhere(filament, spools) {
	const here = new Set(filament.spools.map((s) => s.id));
	const places = new Map();
	for (const s of spools) {
		if (filament.filament == null || s.filament !== filament.filament || s.archived || here.has(s.id)) continue;
		places.set(s.location, (places.get(s.location) ?? 0) + 1);
	}
	return [...places]
		.sort(([a], [b]) => !a - !b || text.compare(a, b))
		.map(([place, n]) => `${n} ${place ? `in ${place}` : 'with no location'}`)
		.join(', ');
}

const title = (f) => f.name || f.material || 'Unnamed filament';

// --- Drawing -----------------------------------------------------------------

const ellipse = (x, k, attrs) => `<ellipse cx="${x}" cy="54" rx="${(40 * k).toFixed(2)}" ry="${(50 * k).toFixed(2)}" ${attrs}/>`;
const FRONT = 44;
const BACK = 68;
const HUB = 0.3;
const SPOKES = [0, 60, 120, 180, 240, 300]
	.map((deg) => {
		const a = ((deg + 15) * Math.PI) / 180;
		const at = (k) => `${(FRONT + 40 * k * Math.cos(a)).toFixed(1)} ${(54 + 50 * k * Math.sin(a)).toFixed(1)}`;
		return `M${at(HUB)}L${at(0.96)}`;
	})
	.join('');

/**
 * One filament as a spool, as full as its spools are together. It reaches as
 * far out as it would on a real spool: half the weight fills more than half
 * the radius.
 */
export function spoolSvg(spool) {
	const colors = spool.colors.map(parse).filter(Boolean);
	const known = level(spool.spools);
	const full = known ?? 1;
	const k = Math.sqrt(HUB ** 2 + full * (0.88 ** 2 - HUB ** 2));
	let face = '';
	let side = '';
	if (full > 0) {
		const top = (54 - 50 * k).toFixed(2);
		const bottom = (54 + 50 * k).toFixed(2);
		const r = `${(40 * k).toFixed(2)} ${(50 * k).toFixed(2)}`;
		const body = `M${FRONT} ${top}H${BACK}A${r} 0 0 1 ${BACK} ${bottom}H${FRONT}A${r} 0 0 0 ${FRONT} ${top}Z`;
		const opacity = (c) => (c.alpha < 1 ? ` fill-opacity="${Math.max(0.3, c.alpha).toFixed(2)}"` : '');
		if (colors.length > 1) {
			const n = colors.length;
			side = `<path d="${body}" fill="${colors[n - 1].hex}"${opacity(colors[n - 1])}/>`;
			if (spool.direction === 'longitudinal') {
				// A color change along the strand winds up as rings.
				face = colors
					.map((c, i) => ellipse(FRONT, HUB + (k - HUB) * (1 - i / n), `fill="${c.hex}"${opacity(c)}`))
					.join('');
			} else {
				// Strands side by side show as slices.
				const at = (i) => {
					const u = (2 * i) / n - 1;
					return [(FRONT + 40 * k * u).toFixed(2), 50 * k * Math.sqrt(1 - u * u)];
				};
				face = colors
					.map((c, i) => {
						const [x1, y1] = at(i);
						const [x2, y2] = at(i + 1);
						const d = `M${x1} ${(54 - y1).toFixed(2)}A${r} 0 0 1 ${x2} ${(54 - y2).toFixed(2)}V${(54 + y2).toFixed(2)}A${r} 0 0 1 ${x1} ${(54 + y1).toFixed(2)}Z`;
						return `<path d="${d}" fill="${c.hex}"${opacity(c)}/>`;
					})
					.join('');
			}
		} else if (colors.length === 1) {
			side = `<path d="${body}" fill="${colors[0].hex}"${opacity(colors[0])}/>`;
			face = ellipse(FRONT, k, `fill="${colors[0].hex}"${opacity(colors[0])}`);
		} else {
			side = `<path d="${body}" class="unset"/>`;
			face = ellipse(FRONT, k, 'class="unset"');
		}
		side += `<path d="${body}" class="shade"/>`;
		for (let w = HUB + 0.09; w < k - 0.02; w += 0.09) face += ellipse(FRONT, w, 'class="wind"');
	}
	return (
		`<svg viewBox="0 0 112 108" aria-hidden="true">` +
		ellipse(BACK, 0.96, 'class="rim back"') +
		`<path d="M${FRONT} 39H${BACK}A12 15 0 0 1 ${BACK} 69H${FRONT}Z" class="core"/>` +
		side +
		face +
		`<path d="${SPOKES}" class="spokes"/>` +
		ellipse(FRONT, 0.96, `class="rim${known == null ? ' unknown' : ''}"`) +
		ellipse(FRONT, HUB, 'class="hub"') +
		ellipse(FRONT, HUB * 0.55, 'class="hole"') +
		(colors.length ? '' : `<text x="${FRONT}" y="71" class="ask big-ask">?</text>`) +
		'</svg>'
	);
}

export function wallHtml(groups) {
	return groups
		.map(({ name, filaments }) => {
			const all = filaments.reduce((n, f) => n + f.spools.length, 0);
			return (
				`<li><h2>${esc(name)} <small>${all}</small></h2><div class="shelf">` +
				filaments
					.map((f) => {
						const n = f.spools.length;
						const about = esc(
							[title(f), f.vendor, f.name && f.material, f.color, count(n), weight(f.spools), f.archived && 'archived'].filter(Boolean).join(', '),
						);
						return (
							`<button type="button" class="spool${f.archived ? ' archived' : ''}" data-key="${esc(f.key)}" title="${about}" aria-label="${about}">` +
							`${spoolSvg(f)}<span>${esc(f.material)}</span>${n > 1 ? `<b>${n}</b>` : ''}</button>`
						);
					})
					.join('') +
				'</div></li>'
			);
		})
		.join('');
}

/** The dots: one for each color you own, pressed to show only that color. */
export function dotsHtml(spools, picked) {
	const counts = new Map();
	for (const s of spools) for (const f of colorsOf(s).finds) counts.set(f, (counts.get(f) ?? 0) + 1);
	if (picked && !counts.has(picked)) counts.set(picked, 0);
	return FAMILIES.filter(([name]) => counts.has(name))
		.map(([name, hex]) => {
			const fill =
				name === 'Multicolor'
					? '<path d="M12 12V1A11 11 0 0 1 21.5 17.5Z" fill="#d0262f"/><path d="M12 12L21.5 17.5A11 11 0 0 1 2.5 17.5Z" fill="#f4cf1d"/><path d="M12 12L2.5 17.5A11 11 0 0 1 12 1Z" fill="#1f63d1"/>'
					: hex
						? `<circle cx="12" cy="12" r="11" fill="${hex}"/>`
						: '<text x="12" y="17" class="ask">?</text>';
			return (
				`<button type="button" class="dot" data-color="${name}" aria-pressed="${name === picked}" title="${name}" aria-label="${name}, ${counts.get(name)}">` +
				`<svg viewBox="0 0 24 24" aria-hidden="true">${fill}<circle cx="12" cy="12" r="11" class="ring"/></svg></button>`
			);
		})
		.join('');
}

export function detailHtml(f, link, more = '') {
	const of = (spools) =>
		weight(spools) + (level(spools) && spools.every((s) => s.remaining != null) ? ` of ${grams.format(spools.reduce((n, s) => n + (s.full ?? 0), 0))} g` : '');
	const rows = [
		['Maker', f.vendor],
		['Material', f.material],
		['Color', f.colors.filter(parse).map((c) => `#${c.toUpperCase()}`).join(', ') || 'not set'],
		['Left', f.spools.length > 1 && of(f.spools)],
	];
	const spools = f.spools.map((s) => {
		const used = s.last_used && `used ${new Date(s.last_used).toLocaleDateString(undefined, { dateStyle: 'medium' })}`;
		const notes = [s.location, used, s.archived && 'archived'].filter(Boolean).join(' · ');
		return (
			`<li><a href="${esc(link)}/spool/show/${s.id}"><span>Spool ${s.id}</span><b>${esc(of([s]))}</b>` +
			`${notes && `<small>${esc(notes)}</small>`}</a></li>`
		);
	});
	return (
		`<div class="big">${spoolSvg(f)}</div><h2>${esc(title(f))}</h2><dl>` +
		rows.filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('') +
		`</dl><ul class="spools">${spools.join('')}</ul>` +
		(more && `<p>Also ${esc(more)}</p>`)
	);
}
