/**
 * Sign in with Apple の identity token 検証(設計書 §11.1)。
 *
 * インターフェースにしているのは、テストで Apple の JWKS を叩かないため。
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { AppError } from "@soonish/domain";

const APPLE_ISSUER = "https://appleid.apple.com";
const APPLE_JWKS_URL = new URL("https://appleid.apple.com/auth/keys");

export interface AppleIdentity {
  /** Apple のユーザー識別子。users.apple_sub になる */
  sub: string;
  email: string | null;
}

export interface AppleIdentityVerifier {
  verify(identityToken: string): Promise<AppleIdentity>;
}

export class RemoteAppleIdentityVerifier implements AppleIdentityVerifier {
  private readonly jwks = createRemoteJWKSet(APPLE_JWKS_URL);

  constructor(private readonly bundleId: string) {}

  async verify(identityToken: string): Promise<AppleIdentity> {
    let payload;
    try {
      ({ payload } = await jwtVerify(identityToken, this.jwks, {
        issuer: APPLE_ISSUER,
        audience: this.bundleId,
      }));
    } catch {
      throw new AppError("unauthorized", "Apple の identity token を検証できませんでした");
    }

    if (!payload.sub) {
      throw new AppError("unauthorized", "Apple の identity token に sub がありません");
    }

    const email = typeof payload["email"] === "string" ? payload["email"] : null;
    return { sub: payload.sub, email };
  }
}
