export function readPrivateFile(response: Response): Promise<unknown>
export function readPrivateGrant(response: Response): Promise<string>
export function readPrivateBytes(response: Response, limit: number): Promise<Uint8Array>
