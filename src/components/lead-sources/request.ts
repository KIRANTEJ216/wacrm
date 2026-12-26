/** Calls one of our own API routes. Throws with the server's message, if it gave one. */
export async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    cache: "no-store",
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? "");
  return json as T;
}

export function messageOf(err: unknown, fallback: string): string {
  return (err instanceof Error && err.message) || fallback;
}
