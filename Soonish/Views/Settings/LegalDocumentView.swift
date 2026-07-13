import SwiftUI

/// In-app viewer for legal documents (privacy policy / terms),
/// with a link to the always-current web version.
struct LegalDocumentView: View {
    let title: LocalizedStringKey
    let body_: LocalizedStringKey
    let webURL: URL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text(body_)
                    .font(.body)
                    .foregroundStyle(.primary)
                    .lineSpacing(4)
                    .frame(maxWidth: .infinity, alignment: .leading)

                Link(destination: webURL) {
                    HStack(spacing: 8) {
                        Image(systemName: "safari")
                            .font(.system(size: 15, weight: .semibold))
                        Text("View on the web")
                            .font(.subheadline.weight(.semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(Color.primary.opacity(0.06))
                    )
                }

                Text(verbatim: webURL.absoluteString)
                    .font(.caption)
                    .foregroundStyle(.tertiary)
                    .frame(maxWidth: .infinity)
            }
            .padding(20)
        }
        .navigationTitle(Text(title))
        .navigationBarTitleDisplayMode(.inline)
    }
}
