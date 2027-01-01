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
	if (!found.length) return { shelf: 'No color set', finds: ['No color set'] };
	const multi = spool.colors.filter(parse).length > 1;
	return multi ? { shelf: 'Multicolor', finds: ['Multicolor', ...found] } : { shelf: found[0], finds: found };
}

/** 0 to 1, or null when Spoolman doesn't know how much was on the spool. */
export function level({ remaining, full }) {
	return remaining == null || !full ? null : Math.min(1, Math.max(0, remaining / full));
}

export const weight = ({ remaining }) =>
	remaining == null ? 'no weight' : remaining < 0.5 ? 'empty' : `${grams.format(remaining)} g`;

export const total = (spools) => {
	const sum = spools.reduce((n, s) => n + (s.remaining ?? 0), 0);
	return sum < 1000 ? `${grams.format(sum)} g` : `${(sum / 1000).toFixed(1)} kg`;
};

const title = (s) => s.name || s.material || `Spool ${s.id}`;

/** Spools left after the filters, in wall order, split into shelves. */
export function arrange(spools, { by = 'color', color = '', search = '', archived = false } = {}) {
	const words = search.toLowerCase().split(/\s+/).filter(Boolean);
	const kept = spools
		.filter((s) => archived || !s.archived)
		.map((s) => {
			const { shelf, finds } = colorsOf(s);
			const first = parse(s.colors.find(parse));
			const { l, h } = first ? oklch(first.hex) : { l: 0, h: 0 };
			return { ...s, color: shelf, finds, l, h };
		})
		.filter((s) => !color || s.finds.includes(color))
		.filter((s) => {
			const hay = [s.name, s.vendor, s.material, s.location, ...s.finds, `#${s.id}`].join(' ').toLowerCase();
			return words.every((w) => hay.includes(w));
		});
	const byColor = (a, b) =>
		ORDER.get(a.color) - ORDER.get(b.color) || b.l - a.l || a.h - b.h || (b.remaining ?? 0) - (a.remaining ?? 0) || a.id - b.id;
	const key = { material: (s) => s.material, location: (s) => s.location }[by];
	kept.sort((a, b) => (key ? !key(a) - !key(b) || text.compare(key(a), key(b)) : 0) || byColor(a, b));
	const shelves = [];
	for (const s of kept) {
		const name = key ? key(s) || `No ${by}` : s.color;
		if (shelves.at(-1)?.name !== name) shelves.push({ name, spools: [] });
		shelves.at(-1).spools.push(s);
	}
	return shelves;
}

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
 * One spool as SVG. The filament reaches as far out as it would on a real
 * spool: half the weight fills more than half the radius.
 */
export function spoolSvg(spool) {
	const colors = spool.colors.map(parse).filter(Boolean);
	const full = level(spool) ?? 1;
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
			face = ellipse(FRONT, k, 'class="unset"') + `<text x="${FRONT}" y="88" class="ask">?</text>`;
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
		ellipse(FRONT, 0.96, 'class="rim"') +
		ellipse(FRONT, HUB, 'class="hub"') +
		ellipse(FRONT, HUB * 0.55, 'class="hole"') +
		'</svg>'
	);
}

export function wallHtml(shelves) {
	return shelves
		.map(({ name, spools }) =>
			spools
				.map((s, i) => {
					const tag = i ? '' : `<span class="tag">${esc(name)} <small>${spools.length}</small></span>`;
					const about = [title(s), s.vendor, s.material, s.color, weight(s), s.archived && 'archived'].filter(Boolean).join(', ');
					return (
						`<li>${tag}<button type="button" class="spool${s.archived ? ' archived' : ''}" data-id="${s.id}" aria-label="${esc(about)}">` +
						`${spoolSvg(s)}<b>${esc(title(s))}</b><span>${esc([weight(s), s.name && s.material].filter(Boolean).join(' · '))}</span></button></li>`
					);
				})
				.join(''),
		)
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

export function detailHtml(s, link) {
	const left = level(s);
	const rows = [
		['Maker', s.vendor],
		['Material', s.material],
		['Left', weight(s) + (left != null && s.remaining >= 0.5 ? ` of ${grams.format(s.full)} g` : '')],
		['Color', s.colors.filter(parse).map((c) => `#${c.toUpperCase()}`).join(', ') || 'not set'],
		['Location', s.location],
		['Last used', s.last_used && new Date(s.last_used).toLocaleDateString(undefined, { dateStyle: 'medium' })],
		['Archived', s.archived && 'yes'],
	];
	return (
		`<div class="big">${spoolSvg(s)}</div><h2>${esc(title(s))}</h2><dl>` +
		rows.filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('') +
		`</dl><a href="${esc(link)}/spool/show/${s.id}">Open spool ${s.id} in Spoolman</a>`
	);
}
