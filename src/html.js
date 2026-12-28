const MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v).replace(/[&<>"']/g, (c) => MAP[c]);

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);

const show = (v) => {
  if (v == null || v === false || v === true) return '';
  if (Array.isArray(v)) return v.map(show).join('');
  return v instanceof Raw ? v.s : esc(v);
};
// Everything put into an html`` template is escaped unless it is itself html`` or raw().
export const html = (parts, ...values) => raw(parts.reduce((out, p, i) => out + show(values[i - 1]) + p));

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Nairobi' });
export const date = (d) => day.format(new Date(d));
