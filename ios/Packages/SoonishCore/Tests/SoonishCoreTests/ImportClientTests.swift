import Foundation
import Testing
@testable import SoonishCore

/**
 Import のクライアント側。

 サーバーとの往復そのものは server 側の統合テストが見ているので、
 ここでは「アプリが取り違えると壊れるところ」だけを固定する:
 スネークケースの status と、multipart の組み立て。
 */
@Suite("ImportJob のデコード")
struct ImportJobDecodingTests {
    private func decode(_ json: String) throws -> ImportJob {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(ImportJob.self, from: Data(json.utf8))
    }

    @Test("preview_ready をそのまま読める(スネークケース)")
    func decodesPreviewReady() throws {
        let job = try decode(
            """
            {"id":"00000000-0000-4000-8000-000000000001","provider":"instagram",
             "status":"preview_ready","preview":null,"importedCount":0,"skippedCount":0,
             "error":null,"createdAt":"2026-08-08T00:00:00Z","finishedAt":null}
            """
        )
        #expect(job.status == .previewReady)
        #expect(job.status.isRunning == false)
    }

    @Test("進行中の状態だけ isRunning になる")
    func runningStates() {
        #expect(ImportJob.Status.uploaded.isRunning)
        #expect(ImportJob.Status.parsing.isRunning)
        #expect(ImportJob.Status.importing.isRunning)
        #expect(!ImportJob.Status.done.isRunning)
        #expect(!ImportJob.Status.failed.isRunning)
    }

    @Test("プレビューの内訳を読める")
    func decodesPreview() throws {
        let job = try decode(
            """
            {"id":"00000000-0000-4000-8000-000000000001","provider":"instagram",
             "status":"preview_ready",
             "preview":{"detectedProvider":"instagram","detectedLabel":"Instagram",
                        "total":243,"duplicates":21,"importable":222,
                        "byType":{"post":243},
                        "samples":[{"title":"@kissa の投稿","url":"https://example.com"}],
                        "truncated":false},
             "importedCount":0,"skippedCount":0,"error":null,
             "createdAt":"2026-08-08T00:00:00Z","finishedAt":null}
            """
        )
        #expect(job.preview?.total == 243)
        #expect(job.preview?.importable == 222)
        #expect(job.preview?.samples.first?.title == "@kissa の投稿")
    }

    @Test("失敗の理由を読める")
    func decodesError() throws {
        let job = try decode(
            """
            {"id":"00000000-0000-4000-8000-000000000001","provider":"generic_json",
             "status":"failed","preview":null,"importedCount":0,"skippedCount":0,
             "error":{"code":"unsupported_format","message":"対応形式が見つかりません"},
             "createdAt":"2026-08-08T00:00:00Z","finishedAt":"2026-08-08T00:00:01Z"}
            """
        )
        #expect(job.status == .failed)
        #expect(job.error?.code == "unsupported_format")
        #expect(job.finishedAt != nil)
    }
}

@Suite("multipart の組み立て")
struct MultipartTests {
    /// 実際のアップロードと同じ手順で本文を作る
    private func buildBody(filename: String, contents: String) -> String {
        var multipart = MultipartBody(boundary: "test-boundary")
        multipart.addField(name: "provider", value: "instagram")
        multipart.addFile(name: "file", filename: filename, data: Data(contents.utf8))
        return String(decoding: multipart.finished(), as: UTF8.self)
    }

    @Test("provider と file の両方が入る")
    func includesBothFields() {
        let text = buildBody(filename: "export.zip", contents: "x")
        #expect(text.contains("name=\"provider\""))
        #expect(text.contains("name=\"file\"; filename=\"export.zip\""))
        #expect(text.contains("instagram"))
    }

    @Test("最後は終端の境界で閉じる")
    func closesWithFinalBoundary() {
        let text = buildBody(filename: "a.json", contents: "[]")
        #expect(text.hasSuffix("--test-boundary--\r\n"))
    }

    @Test("ファイル名はサーバーの形式判定に使われるので保たれる")
    func keepsFilename() {
        // 拡張子が落ちると単体 JSON/CSV のアダプタ判定が効かなくなる
        let text = buildBody(filename: "bookmarks.csv", contents: "url\nhttps://a")
        #expect(text.contains("filename=\"bookmarks.csv\""))
    }
}
