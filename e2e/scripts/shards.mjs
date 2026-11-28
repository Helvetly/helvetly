import { balancedShards } from '../../scripts/test-shards.mjs'

// CI run 46161031921: these specs took 30–108s; the other specs typically took 15s.
const seconds = {
  'portal-scope': 108,
  'closed-gaps': 90,
  import: 60,
  edges: 57,
  'instalment-refunds': 51,
  journeys: 50,
  drawers: 42,
  'scheduling-sync': 41,
  'workspace-restore': 37,
  'form-buttons': 32,
  languages: 30,
}

const weight = (file) => {
  const name = file.replace(/\.spec\.ts$/, '')
  return Object.hasOwn(seconds, name) ? seconds[name] : 15
}

export function specShards(files, count) {
  return balancedShards(
    files.filter((file) => file.endsWith('.spec.ts')),
    count,
    weight,
  )
}
