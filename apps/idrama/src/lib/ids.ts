let counter = 0;
const session = Math.random().toString(36).slice(2, 8);

export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1_000_000;
  return `${prefix}_${session}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function slugify(input: string, fallback = 'idrama'): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii || fallback;
}

export function shortId(): string {
  return Math.random().toString(36).slice(2, 10);
}
