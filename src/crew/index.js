// Index immutable git trees only. Never cache commands run against a live workspace.
const words = (text) => new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);

export function parseIndex(output) {
  const index = [];
  for (const entry of output.split('\0')) {
    const match = entry.match(/^100(?:644|755) blob ([a-f0-9]{40,64})\t([a-zA-Z0-9_][a-zA-Z0-9_./-]{0,139})$/);
    if (!match) continue;
    const [, hash, path] = match;
    if (/(^|\/)\.|^crew\/|(?:secret|credentials|password|token\.json)|\.(?:pem|key|pfx)$/i.test(path)) continue;
    index.push({ hash, path, words: words(path) });
  }
  return index;
}

export function relevant(index, title, limit = 5) {
  const query = words(title);
  const hits = [];
  for (const file of index) {
    let score = 0;
    for (const word of file.words) if (query.has(word)) score++;
    if (score) hits.push({ path: file.path, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.path.length - b.path.length).slice(0, limit).map((f) => f.path);
}
