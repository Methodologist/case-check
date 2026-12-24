import { describe, expect, it } from "vitest";
import { cookieChanges } from "./auth-cookies";

const S = "__Host-amplifygen3.session_token";
const T = "__Host-amplifygen3.two_factor";

describe("cookieChanges", () => {
  it("takes the real cookie, not the stale variants cleared around it", () => {
    const out = cookieChanges(
      [
        `${S}=; Max-Age=0; Path=/; Secure; HttpOnly`,
        `${S}=abc%2Bd%3D; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax`,
        "__Secure-amplifygen3.session_token=; Max-Age=0; Path=/",
      ],
      [S],
    );
    expect(out).toEqual([{ name: S, value: "abc+d=", options: { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 604800 } }]);
  });

  it("clears a used-up cookie the browser sent, and no other", () => {
    const out = cookieChanges([`${T}=; Path=/; Max-Age=0`, `${S}=; Path=/; Max-Age=0`], [T]);
    expect(out.map((c) => [c.name, c.value, c.options.maxAge])).toEqual([[T, "", 0]]);
  });

  it("ignores cookies that aren't about signing in", () => {
    expect(cookieChanges(["other=1; Path=/", "__Host-amplifygen3.session_data=x; Path=/"], [])).toEqual([]);
  });
});
