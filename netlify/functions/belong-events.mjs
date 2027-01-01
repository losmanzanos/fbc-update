// Events feed for belongconsultingco.com
//   GET /api/belong-events
// Reads the public Luma listing for Belong Consulting and returns upcoming and
// past events as JSON, so a new Luma event shows on the Belong site within
// minutes and moves to "Past events" by itself once it is over.
// Belong runs on Shopify, which cannot make this request itself, so it lives here.

const HOST = 'usr-NeIc5S7iA4EDw0x'; // Becca's Luma host profile
const CALENDAR = '';                // set to a Luma calendar id (cal-...) once Belong has its own calendar
const UA = { 'user-agent': 'Mozilla/5.0' };

// Luma stores descriptions as a document tree. Pull out the plain paragraphs.
function paragraphs(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node.type === 'paragraph') {
    const text = (function flat(n) { return (n.text || '') + (n.content || []).map(flat).join(''); })(node).trim();
    if (text) out.push(text);
    return out;
  }
  (node.content || []).forEach((c) => paragraphs(c, out));
  return out;
}

// First real paragraph, trimmed to a sentence break near 200 characters.
function summary(mirror) {
  const p = paragraphs(mirror).find((t) => t.length > 40) || '';
  if (p.length <= 210) return p;
  const cut = p.slice(0, 210), end = cut.lastIndexOf('. ');
  return end > 80 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
}

// Where it happens, in a few words. Never pass a meeting link through.
function place(ev) {
  const g = ev.geo_address_info || {};
  const text = [g.address, g.full_address, g.description].filter(Boolean).join(' ');
  const online = ev.location_type !== 'offline' || /https?:|zoom|meet\.google|teams\./i.test(text) || !text;
  if (online) return { online: true, where: 'Online' };
  return { online: false, where: g.city_state || g.city || 'In person' };
}

function shape(e) {
  const ev = e.event || {}, t = e.ticket_info || {}, p = t.price || {};
  return {
    id: ev.api_id, name: ev.name, start: ev.start_at, end: ev.end_at,
    tz: ev.timezone || 'America/Denver', url: 'https://luma.com/' + ev.url,
    ...place(ev),
    free: !!t.is_free, cents: p.cents ?? null, sold_out: !!t.is_sold_out,
  };
}

async function list() {
  if (CALENDAR) {
    const get = async (period) => {
      const r = await fetch(`https://api.lu.ma/calendar/get-items?calendar_api_id=${CALENDAR}&period=${period}&pagination_limit=30`, { headers: UA });
      if (!r.ok) throw new Error('luma ' + r.status);
      return (await r.json()).entries || [];
    };
    const [future, past] = await Promise.all([get('future'), get('past')]);
    return { future, past };
  }
  const r = await fetch(`https://api.lu.ma/user/profile/events?username=${HOST}`, { headers: UA });
  if (!r.ok) throw new Error('luma ' + r.status);
  const d = await r.json();
  return { future: d.events_hosting || [], past: d.events_past || [] };
}

export default async () => {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
  };
  try {
    const { future, past } = await list();
    const now = Date.now();
    const pub = (e) => e.event && e.event.visibility === 'public' && e.event.url;
    const all = [...future, ...past].filter(pub).map(shape);
    const upcoming = all.filter((e) => new Date(e.end || e.start).getTime() >= now).sort((a, b) => (a.start < b.start ? -1 : 1));
    const done = all.filter((e) => new Date(e.end || e.start).getTime() < now).sort((a, b) => (a.start > b.start ? -1 : 1)).slice(0, 12);

    await Promise.all([...upcoming, ...done].map(async (ev) => {
      try {
        const dr = await fetch(`https://api.lu.ma/event/get?event_api_id=${ev.id}`, { headers: UA });
        if (dr.ok) ev.summary = summary((await dr.json()).description_mirror);
      } catch (_) { /* the card still shows without a summary */ }
    }));

    return new Response(JSON.stringify({ upcoming, past: done }), {
      headers: {
        ...headers,
        'cache-control': 'public, max-age=300',
        'netlify-cdn-cache-control': 'public, s-maxage=600, stale-while-revalidate=86400',
      },
    });
  } catch (_) {
    return new Response(JSON.stringify({ upcoming: [], past: [], error: true }), { status: 502, headers });
  }
};

export const config = { path: '/api/belong-events' };
