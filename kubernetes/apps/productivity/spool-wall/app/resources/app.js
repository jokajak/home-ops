// Ties the wall to the page: reads the spools, draws them, listens for taps.
import { arrange, detailHtml, dotsHtml, total, wallHtml } from './wall.js';

const EVERY_MS = 10_000;
const $ = (id) => document.getElementById(id);
const BY = ['color', 'material', 'location'];

// The view lives in the address, so a reload or a bookmark brings it back.
const query = new URLSearchParams(location.search);
const view = {
	by: BY.includes(query.get('by')) ? query.get('by') : 'color',
	color: query.get('color') ?? '',
	search: query.get('search') ?? '',
	archived: query.has('archived'),
};
let data = null;
let last = '';
let readAt = null;

function draw() {
	if (!data) return;
	const shelves = arrange(data.spools, view);
	const shown = shelves.flatMap((s) => s.spools);
	$('wall').innerHTML = wallHtml(shelves);
	$('dots').innerHTML = dotsHtml(data.spools.filter((s) => view.archived || !s.archived), view.color);
	$('count').textContent = `${shown.length} ${shown.length === 1 ? 'spool' : 'spools'}, ${total(shown)}`;
	$('none').hidden = shown.length > 0;
	$('none').textContent = data.spools.length ? 'No spool matches.' : 'Spoolman has no spools yet.';
	for (const b of $('by').children) b.setAttribute('aria-pressed', String(b.value === view.by));
}

function change(part) {
	Object.assign(view, part);
	const q = new URLSearchParams();
	if (view.by !== 'color') q.set('by', view.by);
	if (view.color) q.set('color', view.color);
	if (view.search) q.set('search', view.search);
	if (view.archived) q.set('archived', '');
	history.replaceState(null, '', q.size ? `?${q}` : location.pathname);
	draw();
}

async function read() {
	try {
		const response = await fetch('api/spools');
		if (!response.ok) throw new Error(response.status);
		const body = await response.text();
		// Redraw only on news, so a quiet wall keeps its focus and scroll.
		if (body !== last) {
			data = JSON.parse(body);
			last = body;
			draw();
		}
		readAt = new Date();
		$('problem').hidden = true;
	} catch {
		$('problem').hidden = false;
		$('problem').textContent = readAt
			? `Spoolman can't be reached. This is the list from ${readAt.toLocaleTimeString([], { timeStyle: 'short' })}.`
			: "Spoolman can't be reached. Trying again every few seconds.";
	}
}

$('dots').addEventListener('click', (e) => {
	const color = e.target.closest('button')?.dataset.color;
	if (!color) return;
	change({ color: color === view.color ? '' : color });
	$('dots').querySelector(`[data-color="${color}"]`)?.focus();
});
$('by').addEventListener('click', (e) => e.target.value && change({ by: e.target.value }));
$('search').addEventListener('input', (e) => change({ search: e.target.value.trim() }));
$('archived').addEventListener('change', (e) => change({ archived: e.target.checked }));
$('wall').addEventListener('click', (e) => {
	const id = Number(e.target.closest('button')?.dataset.id);
	const spool = data.spools.find((s) => s.id === id);
	if (!spool) return;
	$('detail').innerHTML = detailHtml(spool, data.link);
	$('sheet').showModal();
});
// A tap on the dimmed wall lands on the dialog itself, outside its content.
$('sheet').addEventListener('click', (e) => e.target === $('sheet') && $('sheet').close());

$('search').value = view.search;
$('archived').checked = view.archived;
await read();
setInterval(() => document.hidden || read(), EVERY_MS);
document.addEventListener('visibilitychange', () => document.hidden || read());
