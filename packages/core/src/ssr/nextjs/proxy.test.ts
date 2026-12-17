import { NextRequest } from "next/server.js";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { RefreshResult } from "../../lib/types.ts";
import { AUTH_JWT_COOKIE, AUTH_REFRESH_COOKIE } from "../cookies.ts";
import { setupConvexAuthNextjs } from "./index.tsx";

const { mutationMock } = vi.hoisted(() => ({ mutationMock: vi.fn() }));
vi.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    mutation = mutationMock;
  },
}));

function jwt(expSeconds: number): string {
  const b64 = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${b64({ alg: "ES256", typ: "JWT" })}.${b64({ sub: "user-1", exp: expSeconds })}.sig`;
}

describe("convexAuthNextjsProxy", () => {
  afterEach(() => {
    mutationMock.mockReset();
    vi.restoreAllMocks();
  });

  test("does not overwrite cookies the handler deletes after a refresh", async () => {
    const now = 1_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now * 1000);
    mutationMock.mockResolvedValueOnce({
      kind: "rotated",
      tokens: {
        accessToken: jwt(now + 60),
        refreshToken: "refresh-2",
        refreshTokenExpiresAt: (now + 3600) * 1000,
        userId: "user-1",
      },
    } satisfies RefreshResult);

    const { convexAuthNextjsProxy, nextjsProxyRedirect } =
      setupConvexAuthNextjs({
        convexUrl: "https://x.convex.cloud",
        refreshSession: {} as never,
        isAuthenticated: {} as never,
      });

    const proxy = convexAuthNextjsProxy((request) => {
      const response = nextjsProxyRedirect(request, "/signin");
      // Delete one auth cookie; leave the other untouched to verify it still refreshes.
      response.cookies.delete(AUTH_JWT_COOKIE);
      return response;
    });

    const response = await proxy(
      new NextRequest("https://app.test/dashboard", {
        headers: {
          cookie: `${AUTH_JWT_COOKIE}=${jwt(now + 5)}; ${AUTH_REFRESH_COOKIE}=refresh-1`,
        },
      }),
    );

    expect(response.cookies.get(AUTH_JWT_COOKIE)).toMatchObject({
      value: "",
      expires: new Date(0),
    });
    expect(response.cookies.get(AUTH_REFRESH_COOKIE)?.value).toBe("refresh-2");
  });
});
