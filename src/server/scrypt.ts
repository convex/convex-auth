import { constantTimeEqual } from "@oslojs/crypto/subtle";
import { decodeHex, encodeHexLowerCase } from "@oslojs/encoding";
import { scrypt } from "hash-wasm";

export async function hashPassword(password: string): Promise<string> {
  const salt = encodeHexLowerCase(crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(password, salt);
  return `${salt}:${encodeHexLowerCase(key)}`;
}

export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  const parts = hash.split(":");
  if (parts.length !== 2) {
    return false;
  }
  const [salt, key] = parts;
  return constantTimeEqual(await deriveKey(password, salt), decodeHex(key));
}

async function deriveKey(password: string, salt: string): Promise<Uint8Array> {
  return await scrypt({
    password: password.normalize("NFKC"),
    salt,
    costFactor: 16384,
    blockSize: 16,
    parallelism: 1,
    hashLength: 64,
    outputType: "binary",
  });
}
