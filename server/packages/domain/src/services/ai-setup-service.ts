/**
 * AI ピッカーと接続チュートリアルのためのデータ(設計書 §3.6)。
 *
 * 「相談」ボタン → AI 一覧 → 未接続ならその場でチュートリアル、という流れを
 * サーバー 1 リクエストで描けるようにする。手順の文言は feature flag から
 * 差し替えられる(各社の UI が変わってもアプリ更新なしで直せるように)。
 */
import type { Database } from "@soonish/db";
import { ConnectionRepo } from "../repos/connection-repo.js";
import { FeatureFlagRepo } from "../repos/feature-flag-repo.js";

export const AI_SERVICES = ["chatgpt", "claude", "grok", "gemini"] as const;
export type AiService = (typeof AI_SERVICES)[number];

/** 接続に何を渡すか。サービスによって手段が違う(§10.0 の調査結果) */
export type ConnectMethod = "connector_url" | "personal_access_token" | "unsupported";

export interface AiServiceStatus {
  service: AiService;
  displayName: string;
  /** connected: 接続済み / available: 未接続だが接続できる / unsupported: 現状不可 */
  state: "connected" | "available" | "unsupported";
  method: ConnectMethod;
  connectionId: string | null;
  writeMode: string | null;
  lastUsedAt: string | null;
  /** unsupported のときの説明 */
  unsupportedReason: string | null;
  /** チュートリアルの手順。表示順に並ぶ */
  steps: string[];
}

export interface AiSetupOverview {
  /** チュートリアルでコピーさせる MCP エンドポイント */
  mcpUrl: string;
  services: AiServiceStatus[];
}

const DISPLAY_NAMES: Record<AiService, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
  gemini: "Gemini",
};

/**
 * 手順の既定文言。feature flag `ai.<service>.steps` があればそちらが勝つ。
 * 実装時点の各社 UI に基づく。変わったらフラグ側で差し替える(§3.6)。
 */
const DEFAULT_STEPS: Record<AiService, string[]> = {
  chatgpt: [
    "ChatGPT を開き、設定 →「コネクタ」を選びます",
    "「カスタムコネクタを追加」をタップします",
    "下の URL を貼り付けて追加します",
    "Soonish の画面に戻ると、接続が完了しています",
  ],
  claude: [
    "Claude を開き、設定 →「コネクタ」を選びます",
    "「カスタムコネクタを追加」をタップします",
    "下の URL を貼り付けて追加します",
    "Soonish の画面に戻ると、接続が完了しています",
  ],
  grok: [
    "下のトークンをコピーします(この画面を離れると再表示できません)",
    "Grok / xAI の設定で MCP サーバーを追加します",
    "URL を貼り付け、認証トークンとしてコピーしたものを貼ります",
  ],
  gemini: [],
};

/** Plus/Pro が要るサービスは、詰まる前に伝える */
const PLAN_NOTES: Partial<Record<AiService, string>> = {
  chatgpt: "ChatGPT Plus 以上のプランが必要です",
  claude: "Claude Pro 以上のプランが必要です",
};

const UNSUPPORTED_REASONS: Record<string, string> = {
  platform_limitation:
    "個人向けの Gemini アプリは、まだカスタムコネクタの追加に対応していません。対応が始まり次第、ここから接続できるようにします。",
};

export class AiSetupService {
  constructor(
    private readonly db: Database,
    private readonly mcpUrl: string,
  ) {}

  async overview(userId: string): Promise<AiSetupOverview> {
    const flags = await new FeatureFlagRepo(this.db).resolveAll(userId);
    const connections = await new ConnectionRepo(this.db, userId).listConnections();

    const services = AI_SERVICES.map((service) => {
      const connection = connections.find(
        (row) => row.service === service && row.status === "connected",
      );
      const enabled = flags[`ai.${service}.connect`] !== false;

      if (!enabled) {
        const reasonKey = String(flags[`ai.${service}.reason`] ?? "platform_limitation");
        return {
          service,
          displayName: DISPLAY_NAMES[service],
          state: "unsupported" as const,
          method: "unsupported" as const,
          connectionId: null,
          writeMode: null,
          lastUsedAt: null,
          unsupportedReason: UNSUPPORTED_REASONS[reasonKey] ?? reasonKey,
          steps: [],
        };
      }

      const steps = [
        ...((flags[`ai.${service}.steps`] as string[] | undefined) ?? DEFAULT_STEPS[service]),
      ];
      const planNote = PLAN_NOTES[service];
      if (planNote) steps.push(planNote);

      return {
        service,
        displayName: DISPLAY_NAMES[service],
        state: connection ? ("connected" as const) : ("available" as const),
        // Grok は OAuth ではなく Bearer 直指定なので PAT を渡す(§10.0)
        method:
          service === "grok"
            ? ("personal_access_token" as const)
            : ("connector_url" as const),
        connectionId: connection?.id ?? null,
        writeMode: connection?.writeMode ?? null,
        lastUsedAt: connection?.lastUsedAt?.toISOString() ?? null,
        unsupportedReason: null,
        steps,
      };
    });

    return { mcpUrl: this.mcpUrl, services };
  }
}
