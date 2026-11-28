// Longest files first, filling the lightest shard. Break ties by path so every runner makes the same lists.
export function balancedShards(files, count, seconds) {
  const shards = Array.from({ length: count }, () => [])
  const loads = Array(count).fill(0)
  const ordered = files.toSorted().toSorted((a, b) => seconds(b) - seconds(a))
  for (const file of ordered) {
    const at = loads.indexOf(Math.min(...loads))
    shards[at].push(file)
    loads[at] += seconds(file)
  }
  return shards
}
