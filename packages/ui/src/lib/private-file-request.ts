export async function privateFileRequest(
  keyFile: File,
  data: Record<string, unknown>,
): Promise<unknown> {
  if (keyFile.size !== 32) throw new Error('Invalid unlock file')
  const unlockSecret = new Uint8Array(await keyFile.arrayBuffer())
  const worker = new Worker(new URL('./private-record.worker.mjs', import.meta.url), {
    type: 'module',
  })
  const channel = new MessageChannel()
  try {
    return await new Promise((resolve, reject) => {
      worker.onerror = () => reject(new Error('Private file operation failed'))
      channel.port1.onmessageerror = () => reject(new Error('Invalid private file response'))
      channel.port1.onmessage = ({ data }) => {
        if (data?.error || !data?.result) reject(new Error('Private file operation failed'))
        else resolve(data.result)
      }
      worker.postMessage({ ...data, unlockSecret }, [channel.port2, unlockSecret.buffer])
    })
  } finally {
    channel.port1.close()
    worker.terminate()
    if (unlockSecret.byteLength) unlockSecret.fill(0)
  }
}
