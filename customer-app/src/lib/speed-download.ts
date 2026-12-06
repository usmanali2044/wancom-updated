export async function downloadInternet(bytes: number, signal?: AbortSignal) {
  const res = await fetch(`https://speed.cloudflare.com/__down?bytes=${bytes}&r=${Date.now()}`, { signal });
  if (!res.ok) throw new Error('Download test failed. Check your connection and try again.');
  return res.arrayBuffer();
}

export async function measureRoomDownload(signal: AbortSignal, onProgress: (completed: number) => void) {
  const samples: number[] = [];
  for (let sample = 0; sample < 3; sample++) {
    const started = performance.now();
    const buffer = await downloadInternet(1_000_000, signal);
    if (buffer.byteLength !== 1_000_000) throw new Error('Download test was incomplete. Try again.');
    const seconds = Math.max(0.001, (performance.now() - started) / 1000);
    samples.push(buffer.byteLength * 8 / seconds / 1_000_000);
    onProgress(samples.length);
  }
  const [low, median, high] = samples.sort((a, b) => a - b);
  return { mbps: Math.round(median * 10) / 10, varied: high - low > median * 0.4 };
}

export function compareRoom(speed: number, baseline: number) {
  if (baseline <= 0) return null;
  return Math.round(100 * (speed - baseline) / baseline);
}
