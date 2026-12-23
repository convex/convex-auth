import { expect, test } from "vitest";
import { hashPassword, verifyPassword } from "../../src/server/scrypt";

const PASSWORD = "correct horse battery staple";

const LUCIA_HASHES = [
  {
    name: "an ASCII password",
    password: PASSWORD,
    hash: "0273c1615c3af975fe8030b4f37fe94e:ede920f31d916ce43666e456ab03bd3f60257cd6d45627ee7c535007ec417ee7d160083fdc68a792f7fb45c0884a1fb06611d99ed841ee2770da19a845672a4f",
  },
  {
    name: "a password changed by NFKC normalization",
    password: "o\uFB03ce cafe\u0301 44448888",
    hash: "e626d09d903fdf6d08a4f3804bdba66f:8a6cc0f62903a95af51edccdb2a3340f709550e2b6a2407e002364854eea7891638740360bce064f1938c48e8c37464373a51de39785134b8d60a21c96999d25",
  },
  {
    name: "an empty password",
    password: "",
    hash: "411982ac3b890288f4ac923006057531:7dfddb4390e998029c07acea315d1da4a5985278749974b7ea80a81401d157ad1b68453b5d69b0082113f5270cffc386f11b336afd098291b57c947b54e4ba2b",
  },
  {
    name: "a password with a lone surrogate",
    password: "p\uD800ssword",
    hash: "7fa2b23e14b23b56149ce29253523c15:5766ada16f8e786e8205e9ffdd7cc09438d43327b78e4f6d8324396264ed766f4668e453ec55e0a21f0b584690c2191e9d15e76e8bb915669a5c43cec171b100",
  },
  {
    name: "a password longer than a SHA-256 block",
    password: "🔑".repeat(40),
    hash: "33df307933402343341e93fead07b0e6:147ee4ef8ae3c72f536d70bbb126bdc773eed3ac3852ce3b99393323745b8172b39de5d047c97049222a0cfaa5a4f72abddfe1b5817a66557822f2df1d212f4d",
  },
];

test.each(LUCIA_HASHES)(
  "verifies a Lucia hash of $name",
  async ({ password, hash }) => {
    expect(await verifyPassword(password, hash)).toBe(true);
    expect(await verifyPassword(`${password}x`, hash)).toBe(false);
  },
);

test("hashes with a random salt in the Lucia format", async () => {
  const hashes = await Promise.all([
    hashPassword(PASSWORD),
    hashPassword(PASSWORD),
  ]);

  expect(hashes[0]).not.toBe(hashes[1]);
  for (const hash of hashes) {
    expect(hash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(await verifyPassword(PASSWORD, hash)).toBe(true);
  }
});

test("handles malformed hashes like Lucia", async () => {
  const [salt, key] = LUCIA_HASHES[0].hash.split(":");

  expect(await verifyPassword(PASSWORD, `${salt}:${key.toUpperCase()}`)).toBe(
    true,
  );
  expect(await verifyPassword(PASSWORD, "")).toBe(false);
  expect(await verifyPassword(PASSWORD, `s2:${salt}:${key}`)).toBe(false);
  expect(await verifyPassword(PASSWORD, `${salt}:${key.slice(2)}`)).toBe(false);
  await expect(verifyPassword(PASSWORD, `${salt}:not-hex`)).rejects.toThrow();
});
