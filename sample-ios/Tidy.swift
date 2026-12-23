import SwiftUI

struct Item: Codable, Identifiable {
    var id: Int
    var title: String
    var notes: String
}

@MainActor
final class Tasks: ObservableObject {
    static let seed = [
        Item(id: 1, title: "Pick up coffee", notes: "Two bags of espresso"),
        Item(id: 2, title: "Plan the neighborhood garden party", notes: "Ask Sam about chairs")
    ]
    private let store: UserDefaults?
    @Published var items: [Item] {
        didSet { persist() }
    }

    init() {
        let args = ProcessInfo.processInfo.arguments
        store = args.contains("--memory") ? nil : .standard
        if !args.contains("--reset"), let data = store?.data(forKey: "tasks"),
           let saved = try? JSONDecoder().decode([Item].self, from: data) {
            items = saved
        } else {
            items = Self.seed
            persist()
        }
    }

    private func persist() {
        store?.set(try? JSONEncoder().encode(items), forKey: "tasks")
    }
}

@main
struct Tidy: App {
    @StateObject private var tasks = Tasks()
    @AppStorage("locked") private var locked = ProcessInfo.processInfo.arguments.contains("--sign-in")
    @AppStorage("signedIn") private var signedIn = false
    init() {
        // Remembered, because only the first launch gets the arguments.
        if ProcessInfo.processInfo.arguments.contains("--sign-in") { UserDefaults.standard.set(true, forKey: "locked") }
    }
    var body: some Scene {
        WindowGroup {
            if locked && !signedIn { SignIn(signedIn: $signedIn) } else {
            TabView {
                Inbox().tabItem { Label("Tasks", systemImage: "checklist") }
                NavigationStack {
                    List(tasks.items) { item in
                        HStack {
                            VStack(alignment: .leading) {
                                Text("Today").foregroundStyle(.black).font(.caption)
                                Text(item.title)
                            }
                            Spacer()
                            Button("Edit") { selected = item }
                                .buttonStyle(.borderless)
                                .accessibilityIdentifier("calendar.edit.\(item.id)")
                        }
                    }.navigationTitle("Calendar")
                    .sheet(item: $selected) { item in
                        NavigationStack { Detail(item: item) }
                    }
                }.tabItem { Label("Calendar", systemImage: "calendar") }
                NavigationStack {
                    Form {
                        Button("Delete all tasks", role: .destructive) { tasks.items.removeAll() }
                            .accessibilityIdentifier("tasks.delete")
                        Button("Show sample alert") { showAlert = true }
                            .accessibilityIdentifier("sample.alert")
                            .alert("Local sample", isPresented: $showAlert) {
                                Button("Close", role: .cancel) {}
                            }
                        if ProcessInfo.processInfo.arguments.contains("--explore") {
                            Section("Reference") {
                                ForEach(1...20, id: \.self) { i in
                                    Text("Local reminder \(i)")
                                }
                                NavigationLink("About Tidy") {
                                    Form { Text("Tidy runs offline.") }.navigationTitle("About Tidy")
                                }.accessibilityIdentifier("settings.about")
                            }
                        }
                    }.navigationTitle("Settings")
                }.tabItem { Label("Settings", systemImage: "gear") }
            }.environmentObject(tasks).tint(.indigo)
            }
        }
    }
    @State private var selected: Item?
    @State private var showAlert = false
}

/// Shown after a launch with --sign-in, until someone signs in. Any password works.
struct SignIn: View {
    @Binding var signedIn: Bool
    @State private var password = ""
    var body: some View {
        Form {
            SecureField("Password", text: $password).accessibilityIdentifier("signin.password")
            Button("Sign in") { signedIn = true }.disabled(password.isEmpty)
        }
    }
}

struct Inbox: View {
    @EnvironmentObject var tasks: Tasks
    @State private var adding = false
    var body: some View {
        NavigationStack {
            List {
                Section("Today") {
                    ForEach(tasks.items) { item in
                        NavigationLink {
                            Detail(item: item)
                        } label: {
                            Label(item.title, systemImage: "circle")
                                .lineLimit(1).frame(height: 32)
                        }.accessibilityIdentifier("task.\(item.id)")
                    }
                }
            }
            .navigationTitle("Tasks")
            .toolbar {
                Button { adding = true } label: {
                    Image(systemName: "plus").accessibilityHidden(true)
                }.accessibilityLabel(Text("")).accessibilityIdentifier("tasks.add")
            }
            .sheet(isPresented: $adding) { CreateTask() }
        }
    }
}

struct Detail: View {
    let item: Item
    @EnvironmentObject var tasks: Tasks
    @State private var editing = false
    @State private var title = ""
    var body: some View {
        Form {
            Text(title).accessibilityIdentifier("detail.title")
            Text(item.notes)
            Button("Edit") { editing = true }.accessibilityIdentifier("detail.edit")
        }
        .onAppear { title = item.title }
        .navigationTitle("Task")
        .sheet(isPresented: $editing) {
            EditTask(title: $title) { saved in
                // Planted fault: the normal build updates the preview only.
                #if FIXED
                if let i = tasks.items.firstIndex(where: { $0.id == item.id }) { tasks.items[i].title = saved }
                #endif
            }
        }
    }
}

struct EditTask: View {
    @Binding var title: String
    let save: (String) -> Void
    @State private var draft = ""
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                TextField("Title", text: $draft).accessibilityIdentifier("edit.title")
                Button("Save") {
                    title = draft
                    save(draft)
                    dismiss()
                }.accessibilityIdentifier("edit.save")
            }.navigationTitle("Edit task").onAppear { draft = title }
        }
    }
}

struct CreateTask: View {
    @EnvironmentObject var tasks: Tasks
    @Environment(\.dismiss) private var dismiss
    @State private var step = 0
    @State private var title = ""
    @State private var notes = ""
    private let headings = ["New task", "Title", "Notes", "Preview", "Confirm"]
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            ProgressView(value: Double(step + 1), total: 5)
            Text(headings[step]).font(.largeTitle.bold())
            switch step {
            case 0: Text("Add a task to today’s list.")
            case 1: TextField("Title", text: $title).accessibilityIdentifier("create.title")
            case 2: TextField("Notes", text: $notes).accessibilityIdentifier("create.notes")
            case 3: Text(title); Text(notes)
            default:
                Text("Add to Today?")
                TextField("Title", text: $title).accessibilityIdentifier("confirm.title")
            }
            Spacer()
            Button(step == 4 ? "Save" : "Next") {
                if step < 4 { step += 1; return }
                tasks.items.append(Item(id: (tasks.items.map(\.id).max() ?? 0) + 1,
                                        title: title, notes: notes))
                dismiss()
            }
            .buttonStyle(.borderedProminent)
            .accessibilityIdentifier("create.\(step)")
            .disabled(step > 0 && title.isEmpty)
        }
        .textFieldStyle(.roundedBorder).padding(28)
        .ignoresSafeArea(.keyboard, edges: step == 4 ? .bottom : [])
    }
}
