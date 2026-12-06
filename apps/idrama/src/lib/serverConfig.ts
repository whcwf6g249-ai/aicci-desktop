export function serverBase(): string {
  return import.meta.env.BASE_URL.replace(/\/+$/, '');
}

export function studioFetch(input: string, options?: RequestInit): Promise<Response> {
  const headers = new Headers(options?.headers);
  headers.set('x-toonflow-workspace', '1');
  return fetch(input, { ...options, headers });
}
