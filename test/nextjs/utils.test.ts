import type { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { isCorsRequest } from "../../src/nextjs/server/utils";

function requestWithOrigin(origin: string): NextRequest {
  return {
    headers: new Headers({ Origin: origin, Host: "example.com" }),
    url: "https://example.com/",
  } as unknown as NextRequest;
}

test("malformed Origin is treated as cross-origin", () => {
  expect(isCorsRequest(requestWithOrigin("not-a-url"))).toBe(true);
});

test("same-origin and cross-origin requests are classified", () => {
  expect(isCorsRequest(requestWithOrigin("https://example.com"))).toBe(false);
  expect(isCorsRequest(requestWithOrigin("https://other.example"))).toBe(true);
});
