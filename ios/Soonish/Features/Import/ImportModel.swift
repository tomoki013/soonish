import Foundation
import Observation
import SoonishCore

/**
 取り込みの進行状態(設計書 §9.1)。

 パースも取り込みもサーバー側のジョブなので、アプリは状態をポーリングする。
 プッシュにしないのは、ユーザーがこの画面を開いている数十秒のためだけに
 通知の許諾を要求したくないため。
 */
@MainActor
@Observable
final class ImportModel {
    private(set) var jobs: [ImportJob] = []
    private(set) var isUploading = false

    /// プレビューを出すジョブ。nil ならシートは閉じている
    var activeJob: ImportJob?
    var errorMessage: String?

    var hasError: Bool {
        get { errorMessage != nil }
        set { if !newValue { errorMessage = nil } }
    }

    /// ポーリング間隔。数千件の ZIP でも数十秒で終わる想定
    private let pollInterval: Duration = .seconds(1)
    /// 打ち切り。これを超えたら諦めて履歴を見てもらう
    private let pollLimit = 180

    func loadHistory(api: APIClient) async {
        do {
            jobs = try await api.importJobs()
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func upload(_ url: URL, provider: String, api: APIClient) async {
        isUploading = true
        defer { isUploading = false }

        do {
            let job = try await api.uploadImport(fileURL: url, provider: provider)
            let finished = try await poll(id: job.id, api: api)

            if finished.status == .failed {
                errorMessage = finished.error?.message ?? "取り込めませんでした"
            } else {
                activeJob = finished
            }
            await loadHistory(api: api)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    /// プレビューを確認したうえでの確定。ここで初めて保存物が増える
    func commit(api: APIClient) async {
        guard let job = activeJob else { return }
        do {
            _ = try await api.commitImport(id: job.id)
            let finished = try await poll(id: job.id, api: api)
            activeJob = nil

            if finished.status == .failed {
                errorMessage = finished.error?.message ?? "取り込めませんでした"
            }
            await loadHistory(api: api)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    func cancel() {
        activeJob = nil
    }

    /// 進行中でなくなるまで待つ
    private func poll(id: UUID, api: APIClient) async throws -> ImportJob {
        var latest = try await api.importJob(id: id)
        var attempts = 0

        while latest.status.isRunning, attempts < pollLimit {
            try await Task.sleep(for: pollInterval)
            latest = try await api.importJob(id: id)
            attempts += 1
        }
        return latest
    }
}
