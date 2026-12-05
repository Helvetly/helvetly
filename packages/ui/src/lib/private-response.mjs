// The upload envelope contains two UUIDs and up to 32 MiB encoded as Base64.
export const privateFileLimit = 4 * Math.ceil((32 * 1024 * 1024) / 3) + 256

export async function readPrivateFile(response) {
  return JSON.parse(new TextDecoder().decode(await readPrivateBytes(response, privateFileLimit)))
}

export async function readPrivateGrant(response) {
  // A grant has 6432 binary bytes, wrapped in the API's JSON data field.
  const { data } = JSON.parse(
    new TextDecoder().decode(await readPrivateBytes(response, 8576 + 256)),
  )
  if (typeof data !== 'string' || data.length !== 8576) throw new Error('Invalid private grant')
  return data
}

// Count decoded bytes because Content-Length may be absent or describe compressed data.
export async function readPrivateBytes(response, limit) {
  if (!response.body) throw new Error('Missing private response')
  let remaining = limit
  const bounded = response.body.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        remaining -= chunk.byteLength
        if (remaining < 0) throw new Error('Private response exceeds its size limit')
        controller.enqueue(chunk)
      },
    }),
  )
  return new Uint8Array(await new Response(bounded).arrayBuffer())
}
