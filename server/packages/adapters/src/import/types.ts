/**
 * Import の Provider Adapter(設計書 §9.2)。
 *
 * 各社のエクスポート形式は予告なく変わる。だから「形式を固定して受け取る」のではなく、
 * `detect()` で中身を見て選び、外れたら Generic 系に落ちる作りにしてある。
 * 新しい提供元を足すときは、このファイルではなく registry.ts に足す。
 */
import type { ItemType } from "@soonish/domain";

/** ZIP を展開した後の 1 ファイル。バイト列のまま持つ(文字コードは各アダプタが決める) */
export interface FileEntry {
  /** ZIP 内のパス。区切りは常に "/" */
  path: string;
  bytes: Uint8Array;
}

export function decodeText(bytes: Uint8Array): string {
  // BOM 付き UTF-8 を素通しすると先頭キーが壊れる(Google の CSV で実際に出る)
  return new TextDecoder("utf-8").decode(bytes).replace(/^﻿/, "");
}

/** アダプタが吐く中間形。元データをできるだけ落とさずに持つ */
export interface RawImportRecord {
  /** provider 側の一意 ID。無ければ null(URL で dedupe する) */
  originalId: string | null;
  url: string | null;
  title: string | null;
  text: string | null;
  /** エクスポート元での作成時刻 */
  capturedAt: Date | null;
  /** 元レコード全体。将来の再解釈のために捨てない(§9.3) */
  raw: Record<string, unknown>;
}

/** 正規化済み。ここから SavedItem + SourceContext を作る */
export interface NormalizedItem {
  provider: string;
  originalId: string | null;
  type: ItemType | null;
  url: string | null;
  title: string | null;
  text: string | null;
  capturedAt: Date | null;
  raw: Record<string, unknown>;
}

export interface ImportAdapter {
  provider: string;
  /** 表示名。プレビュー画面と履歴に出す */
  label: string;
  detect(files: FileEntry[]): boolean;
  parse(files: FileEntry[]): AsyncIterable<RawImportRecord>;
  normalize(record: RawImportRecord): NormalizedItem;
}

/** 多くのアダプタで共通の normalize。type は保存側の推定に委ねる */
export function normalizeWith(provider: string, record: RawImportRecord): NormalizedItem {
  return {
    provider,
    originalId: record.originalId,
    type: null,
    url: record.url,
    title: record.title,
    text: record.text,
    capturedAt: record.capturedAt,
    raw: record.raw,
  };
}

/** エクスポートの時刻表現はバラバラ。秒 epoch・ミリ秒 epoch・ISO・空文字が混ざる */
export function toDate(value: unknown): Date | null {
  if (value == null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") {
    // 10 桁までは秒、それ以上はミリ秒とみなす
    const ms = value < 1e11 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) return toDate(Number(trimmed));
    const date = new Date(trimmed);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

/**
 * Instagram のエクスポートは UTF-8 を Latin-1 として書き出す既知のバグがあり、
 * 日本語のキャプションが "ãã«ã" のように化ける。読める側に倒して直す。
 */
export function fixMojibake(input: string): string {
  // UTF-8 の先行バイト(C2-EF)+ 継続バイト(80-BF)がそのまま文字になっている状態。
  // 日本語は 3 バイト(E3 82 AB)なので、C2-C3 だけ見ていると取り逃す
  if (!/[\u00C2-\u00EF][\u0080-\u00BF]/.test(input)) return input;
  try {
    const bytes = Uint8Array.from([...input].map((ch) => ch.charCodeAt(0) & 0xff));
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return decoded;
  } catch {
    return input;
  }
}

export function firstNonEmpty(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}
