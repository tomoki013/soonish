/**
 * iOS アプリ用のトークン発行(設計書 §11.1)。
 *
 * access は短命 JWT(ステートレスに検証)、refresh は DB 側にハッシュで保管して
 * rotation する。永続化は TokenRepo に委ね、ここは署名と方針だけを持つ。
 */
import { randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { AppError, type TokenRepo } from "@soonish/domain";

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const IOS_CLIENT_ID = "ios";
const IOS_SCOPES = ["soonish:read", "soonish:write"];

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export class TokenService {
  private readonly key: Uint8Array;

  constructor(
    private readonly tokens: TokenRepo,
    signingSecret: string,
  ) {
    this.key = new TextEncoder().encode(signingSecret);
  }

  async issuePair(userId: string): Promise<TokenPair> {
    const accessToken = await new SignJWT({ sub: userId })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(this.key);

    const refreshToken = randomBytes(32).toString("base64url");
    await this.tokens.store({
      userId,
      clientId: IOS_CLIENT_ID,
      kind: "refresh",
      token: refreshToken,
      scopes: IOS_SCOPES,
      expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS),
    });

    return { accessToken, refreshToken, expiresIn: ACCESS_TOKEN_TTL_SECONDS };
  }

  async verifyAccessToken(token: string): Promise<string> {
    try {
      const { payload } = await jwtVerify(token, this.key, { algorithms: ["HS256"] });
      if (!payload.sub) throw new Error("sub がありません");
      return payload.sub;
    } catch {
      throw new AppError("unauthorized", "アクセストークンが無効か期限切れです");
    }
  }

  /**
   * refresh rotation。使ったトークンは即座に失効させる。
   * 失効済みが再提示されたら漏洩とみなし、そのユーザーの refresh を全部止める。
   */
  async rotate(refreshToken: string): Promise<TokenPair> {
    const stored = await this.tokens.findByToken(refreshToken);
    if (!stored || stored.kind !== "refresh") {
      throw new AppError("unauthorized", "リフレッシュトークンが無効です");
    }

    if (stored.revokedAt) {
      await this.tokens.revokeAllForUser(stored.userId, "refresh");
      throw new AppError(
        "unauthorized",
        "リフレッシュトークンが再利用されました。再ログインが必要です",
      );
    }

    if (stored.expiresAt && stored.expiresAt.getTime() < Date.now()) {
      throw new AppError("unauthorized", "リフレッシュトークンの期限が切れています");
    }

    await this.tokens.revoke(stored.id);
    return this.issuePair(stored.userId);
  }
}
