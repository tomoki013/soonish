/**
 * Embedding 生成(設計書 §8)。
 *
 * Anthropic は embedding を提供していないため、ここだけ別プロバイダになる。
 * 差し替え可能にしてあるのは、日本語検索の品質でプロバイダを比較評価するため
 * (設計書 §18 の未決事項)。次元数を変える場合は embeddings 列のマイグレーションが要る。
 */
import { EMBEDDING_DIMENSIONS } from "@soonish/db";

export interface EmbeddingProvider {
  readonly modelId: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<number[][]>;
}

const OPENAI_EMBEDDINGS_URL = "https://api.openai.com/v1/embeddings";

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly dimensions = EMBEDDING_DIMENSIONS;

  constructor(
    private readonly apiKey: string,
    readonly modelId: string = "text-embedding-3-small",
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];

    const response = await fetch(OPENAI_EMBEDDINGS_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: this.modelId,
        input: texts,
        dimensions: this.dimensions,
      }),
    });

    if (!response.ok) {
      throw new Error(`embedding request failed: ${response.status} ${await response.text()}`);
    }

    const payload = (await response.json()) as {
      data: { index: number; embedding: number[] }[];
    };
    // index 順が保証されない前提で並べ直す
    const ordered = new Array<number[]>(texts.length);
    for (const entry of payload.data) ordered[entry.index] = entry.embedding;
    return ordered;
  }
}

/**
 * API キー無しでもパイプラインが通るようにするための決定的なダミー。
 * 文字列のハッシュから安定したベクトルを作る。意味的な近さは表現しないが、
 * 「同じ文字列は同じベクトル」という性質だけは本物と一致する。
 */
export class HashEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = "hash-stub";
  readonly dimensions = EMBEDDING_DIMENSIONS;

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => this.embedOne(text));
  }

  private embedOne(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    // 文字 3-gram を次元に散らす。同じ語を含む文どうしは近くなる
    const normalized = text.toLowerCase();
    for (let i = 0; i < normalized.length; i += 1) {
      const gram = normalized.slice(i, i + 3);
      let hash = 2166136261;
      for (let j = 0; j < gram.length; j += 1) {
        hash ^= gram.charCodeAt(j);
        hash = Math.imul(hash, 16777619);
      }
      const index = Math.abs(hash) % this.dimensions;
      vector[index] = (vector[index] ?? 0) + 1;
    }

    const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
    if (norm === 0) {
      // 空文字でもゼロベクトルは返さない(cosine 距離が定義できないため)
      vector[0] = 1;
      return vector;
    }
    return vector.map((v) => v / norm);
  }
}
