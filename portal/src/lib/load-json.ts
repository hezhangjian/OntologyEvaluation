export async function loadJson<T>(path: string, navigation: Request): Promise<T> {
  const response = await fetch(path + new URL(navigation.url).search, {
    signal: navigation.signal,
    cache: "no-store",
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || `读取失败（${response.status}）`);
  }
  return response.json();
}
