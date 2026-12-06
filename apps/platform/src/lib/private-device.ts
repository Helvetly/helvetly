type Device = { version: 1; credential: string; salt: string; iv: string; ciphertext: string }
type PRF = { prf?: { results?: { first: ArrayBuffer } } }

const address = (user: string) => 'helvetly.private-device.v1:' + user
const associatedData = (user: string) => new TextEncoder().encode(address(user))
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const decode = (value: string) => Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0))

export function hasPrivateDevice(user: string) {
  return localStorage.getItem(address(user)) !== null
}

function checkPIN(pin: string) {
  if (!/^\d{8,32}$/.test(pin)) throw new Error('Invalid private device PIN')
}

function prfBytes(credential: PublicKeyCredential) {
  const first = (credential.getClientExtensionResults() as PRF).prf?.results?.first
  return first?.byteLength === 32 ? new Uint8Array(first) : undefined
}

async function deviceSecret(credential: Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>) {
  const existing = (await navigator.credentials.get({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      allowCredentials: [{ type: 'public-key', id: credential }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null
  const output = existing && prfBytes(existing)
  if (!output) throw new Error('Passkey PRF is unavailable')
  return output
}

async function wrappingKey(
  prf: Uint8Array<ArrayBuffer>,
  pin: string,
  salt: Uint8Array<ArrayBuffer>,
) {
  const input = new Uint8Array(32 + pin.length)
  input.set(prf)
  input.set(new TextEncoder().encode(pin), 32)
  try {
    const source = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveKey'])
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 },
      source,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
  } finally {
    input.fill(0)
    prf.fill(0)
  }
}

export async function setupPrivateDevice(user: string, pin: string, file: File) {
  checkPIN(pin)
  if (file.size !== 32) throw new Error('Invalid unlock file')
  return navigator.locks.request(address(user), async () => {
    if (hasPrivateDevice(user)) throw new Error('Private device is already configured')
    const salt = crypto.getRandomValues(new Uint8Array(32))
    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: 'Helvetly' },
        user: {
          id: crypto.getRandomValues(new Uint8Array(32)),
          name: 'Helvetly ZK',
          displayName: 'Helvetly ZK',
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: { residentKey: 'discouraged', userVerification: 'required' },
        extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null
    if (!credential) throw new Error('No private device credential')
    const id = new Uint8Array(credential.rawId)
    const prf = prfBytes(credential) ?? (await deviceSecret(id, salt))
    const key = await wrappingKey(prf, pin, salt)
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const plaintext = new Uint8Array(await file.arrayBuffer())
    try {
      const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: associatedData(user) },
        key,
        plaintext,
      )
      const device: Device = {
        version: 1,
        credential: encode(id),
        salt: encode(salt),
        iv: encode(iv),
        ciphertext: encode(new Uint8Array(ciphertext)),
      }
      localStorage.setItem(address(user), JSON.stringify(device))
    } finally {
      plaintext.fill(0)
    }
  })
}

export async function unlockPrivateDevice(user: string, pin: string) {
  checkPIN(pin)
  const raw = localStorage.getItem(address(user))
  if (!raw) throw new Error('Private device is unavailable')
  const device = JSON.parse(raw) as Device
  if (device.version !== 1) throw new Error('Unknown private device format')
  const salt = decode(device.salt)
  const iv = decode(device.iv)
  const credential = decode(device.credential)
  const ciphertext = decode(device.ciphertext)
  if (salt.length !== 32 || iv.length !== 12 || !credential.length || ciphertext.length !== 48)
    throw new Error('Invalid private device')
  const key = await wrappingKey(await deviceSecret(credential, salt), pin, salt)
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: associatedData(user) },
      key,
      ciphertext,
    ),
  )
  try {
    return new File([plaintext], 'helvetly-recovery.key', { type: 'application/octet-stream' })
  } finally {
    plaintext.fill(0)
  }
}
