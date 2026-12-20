import { SignJWT, jwtVerify } from 'jose';

export interface SessionPayload {
  username: string;
}

function getJwtSecretBytes(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  // A shared default would let anyone forge a session, so refuse to run without a real secret.
  if (!secret || secret.startsWith('CHANGE_ME')) {
    throw new Error('JWT_SECRET is not set or is still a CHANGE_ME placeholder');
  }
  return new TextEncoder().encode(secret);
}

export async function signSessionToken(username: string, expirationTime: string): Promise<string> {
  return new SignJWT({ username })
    .setProtectedHeader({ alg: 'HS256' })
    .setExpirationTime(expirationTime)
    .sign(getJwtSecretBytes());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes(), { algorithms: ['HS256'] });
    if (typeof payload.username !== 'string' || payload.username.length === 0) {
      return null;
    }
    return { username: payload.username };
  } catch {
    return null;
  }
}
