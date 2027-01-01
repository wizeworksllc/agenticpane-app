import AgenticPaneKit
import SwiftUI

struct SignInView: View {
  let fleet: Fleet
  @State private var email = ""
  @State private var password = ""
  @State private var busy = false
  @State private var error: String?
  @FocusState private var field: Field?
  private enum Field { case email, password }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        Image("Mark").resizable().scaledToFit().frame(width: 64, height: 64).accessibilityHidden(true)
        Text("AgenticPane").font(.largeTitle.bold())
        Text("See and answer your coding agents on all your computers.").foregroundStyle(.secondary)
        VStack(spacing: 12) {
          TextField("Email", text: $email)
            .textContentType(.username).keyboardType(.emailAddress)
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .focused($field, equals: .email).submitLabel(.next).onSubmit { field = .password }
          SecureField("Password", text: $password)
            .textContentType(.password)
            .focused($field, equals: .password).submitLabel(.go).onSubmit(signIn)
        }
        .textFieldStyle(.roundedBorder).controlSize(.large)
        if let error { Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red) }
        Button(action: signIn) {
          Group { if busy { ProgressView() } else { Text("Sign in").bold() } }.frame(maxWidth: .infinity)
        }
        .buttonStyle(.borderedProminent).controlSize(.large).foregroundStyle(.black)
        .disabled(busy || email.isEmpty || password.isEmpty)
        SwiftUI.Link("Make an account, or reset your password", destination: fleet.account.server)
          .font(.callout).foregroundStyle(.primary).underline()
        Text("When you sign in, you agree to the [Terms of Service](https://agenticpane.com/terms). See also our [Privacy Policy](https://agenticpane.com/privacy).")
          .font(.footnote).foregroundStyle(.secondary).tint(.primary)
      }
      .frame(maxWidth: 420).padding(24).frame(maxWidth: .infinity)
    }
    .scrollBounceBehavior(.basedOnSize)
  }

  private func signIn() {
    guard !busy, !email.isEmpty, !password.isEmpty else { return }
    busy = true
    error = nil
    Task {
      do {
        try await fleet.signIn(email: email.trimmingCharacters(in: .whitespaces), password: password)
      } catch { self.error = error.localizedDescription }
      busy = false
    }
  }
}
