import { constantTimeEqual } from "@oslojs/crypto/subtle";
import { decodeBase64, decodeHex, encodeHexLowerCase } from "@oslojs/encoding";
import { SCRYPT_WASM_BASE64 } from "./scryptWasm.js";

type ScryptExports = {
  memory: WebAssembly.Memory;
  alloc: (length: number) => number;
  derive_key: (
    password: number,
    passwordLength: number,
    salt: number,
    saltLength: number,
  ) => number;
};

const KEY_LENGTH = 64;

let compiledModule: Promise<WebAssembly.Module> | undefined;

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
  // WebAssembly memory never shrinks, so a fresh instance per call is what
  // releases the 32 MiB that scrypt needs.
  const { memory, alloc, derive_key } = await instantiate();

  const write = (value: string) => {
    const bytes = new TextEncoder().encode(value);
    const pointer = alloc(bytes.length);
    new Uint8Array(memory.buffer).set(bytes, pointer);
    return [pointer, bytes.length] as const;
  };

  const pointer = derive_key(
    ...write(password.normalize("NFKC")),
    ...write(salt),
  );
  return new Uint8Array(memory.buffer).slice(pointer, pointer + KEY_LENGTH);
}

async function instantiate(): Promise<ScryptExports> {
  compiledModule ??= WebAssembly.compile(decodeBase64(SCRYPT_WASM_BASE64));
  const instance = await WebAssembly.instantiate(await compiledModule);
  return instance.exports as ScryptExports;
}
