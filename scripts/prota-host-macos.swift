import AppKit
import Foundation
import Network
import WebKit

// Prota macOS 桌面应用与常驻菜单栏宿主
// 职责:
//   1. 单实例守卫: 再次双击 Prota.app 时直接唤起主窗口(或当前启动页)
//   2. 原生独立窗口: 内嵌 WKWebView 展示启动页与工作台, 无浏览器地址栏与 localhost/端口暴露
//   3. 准备阶段: 调用 scripts/bootstrap-macos.sh (PROTA_HOST_MANAGED=1) 校验/安装运行时与依赖
//   4. 托管阶段: 以非 detached 子进程拉起 bridge.py 和 agent-server.mjs, 构成单一进程树
//   5. 生死绑定: 退出时优雅关闭子进程, 并通过 stdin pipe 保证宿主异常死亡时不留孤儿进程
//
// 编译:
//   swiftc -O scripts/prota-host-macos.swift -o Protadev.app/Contents/MacOS/Prota
//   codesign --force --deep --sign - Protadev.app
//   (或运行 npm run app:build:macos 生成独立完整版 dist/Prota.app)

struct LaunchStatus: Decodable {
    let step: Int?
    let title: String?
    let detail: String?
    let show: Bool?
    let state: String?
}

struct ServiceSpec: Decodable {
    let command: String
    let args: [String]
    let logFile: String
    let reuse: Bool?
}

struct LaunchPlan: Decodable {
    let root: String
    let identity: String
    let bridgePort: Int
    let agentPort: Int
    let bridgeBuild: String
    let agentBuild: String
    let portalUrl: String
    let bridgeHealthUrl: String
    let agentHealthUrl: String
    let bridge: ServiceSpec
    let agent: ServiceSpec
    let env: [String: String]
}

struct HealthResponse: Decodable {
    let installation: String?
    let build: String?
    let activeRuns: Int?
}

final class ManagedService {
    let name: String
    let spec: ServiceSpec
    let root: String
    let env: [String: String]

    private var process: Process?
    private var stdinPipe: Pipe?
    private var logHandle: FileHandle?
    private var restartCount = 0
    private var lastStartTime = Date.distantPast
    private var isStopping = false
    private let lock = NSLock()

    var onUnexpectedFailure: ((String) -> Void)?

    init(name: String, spec: ServiceSpec, root: String, env: [String: String]) {
        self.name = name
        self.spec = spec
        self.root = root
        self.env = env
    }

    var isRunning: Bool {
        lock.lock()
        defer { lock.unlock() }
        return process?.isRunning ?? false
    }

    func start() throws {
        lock.lock()
        isStopping = false
        lock.unlock()
        try spawnProcess()
    }

    private func spawnProcess() throws {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: spec.command)
        proc.arguments = spec.args
        proc.currentDirectoryURL = URL(fileURLWithPath: root)

        var mergedEnv = ProcessInfo.processInfo.environment
        for (k, v) in env {
            mergedEnv[k] = v
        }
        mergedEnv["PROTA_PARENT_WATCH"] = "1"
        proc.environment = mergedEnv

        let pipe = Pipe()
        proc.standardInput = pipe

        let logURL = URL(fileURLWithPath: spec.logFile)
        try? FileManager.default.createDirectory(
            at: logURL.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        if !FileManager.default.fileExists(atPath: spec.logFile) {
            FileManager.default.createFile(atPath: spec.logFile, contents: nil)
        }
        let handle = try FileHandle(forWritingTo: logURL)
        handle.seekToEndOfFile()
        proc.standardOutput = handle
        proc.standardError = handle

        proc.terminationHandler = { [weak self] terminated in
            self?.handleTermination(exitCode: terminated.terminationStatus)
        }

        try proc.run()

        lock.lock()
        self.process = proc
        self.stdinPipe = pipe
        self.logHandle = handle
        self.lastStartTime = Date()
        lock.unlock()
    }

    private func handleTermination(exitCode: Int32) {
        lock.lock()
        let stopping = isStopping
        let uptime = Date().timeIntervalSince(lastStartTime)
        try? stdinPipe?.fileHandleForWriting.close()
        try? logHandle?.close()
        stdinPipe = nil
        logHandle = nil
        process = nil

        if stopping {
            lock.unlock()
            return
        }

        if uptime > 10.0 {
            restartCount = 0
        }
        restartCount += 1
        let attempt = restartCount
        lock.unlock()

        if attempt > 5 {
            onUnexpectedFailure?(name)
            return
        }

        let delay = min(Double(1 << (attempt - 1)), 10.0)
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self else { return }
            self.lock.lock()
            let shouldSkip = self.isStopping
            self.lock.unlock()
            if shouldSkip { return }
            do {
                try self.spawnProcess()
            } catch {
                self.onUnexpectedFailure?(self.name)
            }
        }
    }

    func stop(timeout: TimeInterval = 3.0) {
        lock.lock()
        isStopping = true
        let proc = process
        let pipe = stdinPipe
        let handle = logHandle
        lock.unlock()

        try? pipe?.fileHandleForWriting.close()
        if let proc, proc.isRunning {
            proc.terminate()
            let deadline = Date().addingTimeInterval(timeout)
            while proc.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
            }
        }
        try? handle?.close()

        lock.lock()
        process = nil
        stdinPipe = nil
        logHandle = nil
        lock.unlock()
    }
}

struct LaunchWebSnapshot: Encodable {
    var state: String
    var step: Int
    var title: String
    var detail: String
    var url: String?
    var logTail: String
    var logPath: String
}

final class LaunchHTTPServer {
    private let portalDir: String
    private let logPath: String
    private let queue = DispatchQueue(label: "app.prota.launch-http", qos: .userInitiated)
    private let lock = NSLock()

    private var listener: NWListener?
    private var snapshot: LaunchWebSnapshot
    private var lastPollDate: Date = .distantPast
    private var boundPort: UInt16 = 0

    var onRetry: (() -> Void)?

    private static let allowedFiles: [String: (relativePath: String, contentType: String)] = [
        "/": ("launch.html", "text/html; charset=utf-8"),
        "/launch.html": ("launch.html", "text/html; charset=utf-8"),
        "/launch.css": ("launch.css", "text/css; charset=utf-8"),
        "/launch.js": ("launch.js", "application/javascript; charset=utf-8"),
        "/ui/tokens.css": ("ui/tokens.css", "text/css; charset=utf-8"),
        "/ui/components.css": ("ui/components.css", "text/css; charset=utf-8"),
        "/favicon.svg": ("favicon.svg", "image/svg+xml"),
    ]

    init(portalDir: String, logPath: String) {
        self.portalDir = portalDir
        self.logPath = logPath
        self.snapshot = LaunchWebSnapshot(
            state: "preparing",
            step: 1,
            title: "正在启动 Prota",
            detail: "正在检查运行环境…",
            url: nil,
            logTail: "",
            logPath: logPath
        )
    }

    var urlString: String? {
        lock.lock()
        let port = boundPort
        lock.unlock()
        guard port > 0 else { return nil }
        return "http://127.0.0.1:\(port)/"
    }

    func start() -> String? {
        lock.lock()
        if boundPort > 0, listener != nil {
            let existing = "http://127.0.0.1:\(boundPort)/"
            lock.unlock()
            return existing
        }
        lock.unlock()

        let params = NWParameters.tcp
        params.allowLocalEndpointReuse = true
        params.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)

        guard let nwListener = try? NWListener(using: params) else {
            return nil
        }

        let sem = DispatchSemaphore(value: 0)
        var signaled = false
        let signalOnce = {
            if !signaled {
                signaled = true
                sem.signal()
            }
        }

        nwListener.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                if let port = nwListener.port?.rawValue {
                    self?.lock.lock()
                    self?.boundPort = port
                    self?.lock.unlock()
                }
                signalOnce()
            case .failed, .cancelled:
                signalOnce()
            default:
                break
            }
        }

        nwListener.newConnectionHandler = { [weak self] conn in
            self?.handleConnection(conn)
        }

        lock.lock()
        self.listener = nwListener
        lock.unlock()

        nwListener.start(queue: queue)
        _ = sem.wait(timeout: .now() + 2.0)
        return urlString
    }

    func stop() {
        lock.lock()
        let active = listener
        listener = nil
        boundPort = 0
        lock.unlock()
        active?.cancel()
    }

    func update(state: String? = nil, step: Int? = nil, title: String? = nil, detail: String? = nil, url: String? = nil) {
        let tail = readLogTail(maxBytes: 4096)
        lock.lock()
        if let state { snapshot.state = state }
        if let step { snapshot.step = step }
        if let title, !title.isEmpty { snapshot.title = title }
        if let detail { snapshot.detail = detail }
        if let url { snapshot.url = url }
        snapshot.logTail = tail
        snapshot.logPath = logPath
        lock.unlock()
    }

    func hadRecentClient(within seconds: TimeInterval) -> Bool {
        lock.lock()
        let date = lastPollDate
        lock.unlock()
        return Date().timeIntervalSince(date) <= seconds
    }

    private func readLogTail(maxBytes: Int) -> String {
        guard let handle = FileHandle(forReadingAtPath: logPath) else { return "" }
        defer { try? handle.close() }
        let fileSize = handle.seekToEndOfFile()
        if fileSize == 0 { return "" }
        let startOffset = fileSize > UInt64(maxBytes) ? fileSize - UInt64(maxBytes) : 0
        handle.seek(toFileOffset: startOffset)
        let data = handle.readDataToEndOfFile()
        var text = String(decoding: data, as: UTF8.self)
        if startOffset > 0, let firstNewline = text.firstIndex(of: "\n") {
            text = String(text[text.index(after: firstNewline)...])
        }
        return text
    }

    private func handleConnection(_ conn: NWConnection) {
        conn.start(queue: queue)
        conn.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, _, error in
            guard let self else {
                conn.cancel()
                return
            }
            guard error == nil, let data, !data.isEmpty else {
                conn.cancel()
                return
            }
            let raw = String(decoding: data, as: UTF8.self)
            let firstLine = raw.split(separator: "\r\n", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
            let parts = firstLine.split(separator: " ")
            let method = parts.count > 0 ? String(parts[0]) : "GET"
            let rawPath = parts.count > 1 ? String(parts[1]) : "/"
            let pathOnly = rawPath.split(separator: "?", maxSplits: 1).first.map(String.init) ?? "/"

            self.route(method: method, path: pathOnly, on: conn)
        }
    }

    private func route(method: String, path: String, on conn: NWConnection) {
        if method == "GET" && path == "/api/status" {
            let tail = readLogTail(maxBytes: 4096)
            lock.lock()
            lastPollDate = Date()
            snapshot.logTail = tail
            let current = snapshot
            lock.unlock()
            let body = (try? JSONEncoder().encode(current)) ?? Data("{}".utf8)
            sendResponse(conn, status: "200 OK", contentType: "application/json; charset=utf-8", body: body)
            return
        }

        if method == "POST" && path == "/api/retry" {
            let callback = onRetry
            DispatchQueue.main.async { callback?() }
            sendResponse(conn, status: "200 OK", contentType: "application/json; charset=utf-8", body: Data("{\"ok\":true}".utf8))
            return
        }

        if method == "GET", let entry = Self.allowedFiles[path] {
            let filePath = (portalDir as NSString).appendingPathComponent(entry.relativePath)
            if let data = try? Data(contentsOf: URL(fileURLWithPath: filePath)) {
                sendResponse(conn, status: "200 OK", contentType: entry.contentType, body: data)
                return
            }
        }

        sendResponse(conn, status: "404 Not Found", contentType: "text/plain; charset=utf-8", body: Data("Not Found".utf8))
    }

    private func sendResponse(_ conn: NWConnection, status: String, contentType: String, body: Data) {
        let header = "HTTP/1.1 \(status)\r\nContent-Type: \(contentType)\r\nContent-Length: \(body.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        var packet = Data(header.utf8)
        packet.append(body)
        conn.send(content: packet, completion: .contentProcessed { _ in
            conn.cancel()
        })
    }
}

final class ProtaWindowController: NSWindowController, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    let webView: WKWebView
    private var currentZoom: CGFloat = 1.0
    private var activeDownloads: [ObjectIdentifier: WKDownload] = [:]

    init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let view = WKWebView(frame: .zero, configuration: config)
        view.allowsBackForwardNavigationGestures = false
        if #available(macOS 13.3, *) {
            view.isInspectable = true
        }
        self.webView = view

        let screenFrame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let width = min(max(screenFrame.width * 0.88, 1024), 1440)
        let height = min(max(screenFrame.height * 0.88, 680), 900)
        let originX = screenFrame.midX - width / 2.0
        let originY = screenFrame.midY - height / 2.0
        let rect = NSRect(x: originX, y: originY, width: width, height: height)

        let window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Prota"
        window.minSize = NSSize(width: 960, height: 640)
        window.collectionBehavior = [.fullScreenPrimary]
        window.isReleasedWhenClosed = false
        window.contentView = view
        window.setFrameAutosaveName("ProtaMainWindow")

        super.init(window: window)
        window.delegate = self
        view.navigationDelegate = self
        view.uiDelegate = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func showAndLoad(url: URL, forceReload: Bool = false) {
        let currentURL = webView.url
        let alreadyOnPortal = currentURL?.host == url.host
            && currentURL?.port == url.port
            && (currentURL?.path.hasPrefix("/portal/") == true)
            && url.path.hasPrefix("/portal/")

        if forceReload || currentURL == nil || (!alreadyOnPortal && currentURL != url) {
            var request = URLRequest(url: url)
            request.cachePolicy = .reloadIgnoringLocalCacheData
            webView.load(request)
        }
        presentWindow()
    }

    func presentWindow() {
        guard let window else { return }
        if window.isMiniaturized {
            window.deminiaturize(nil)
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func reloadPage() {
        webView.reload()
    }

    func zoomIn() {
        currentZoom = min(currentZoom + 0.1, 2.0)
        webView.pageZoom = currentZoom
    }

    func zoomOut() {
        currentZoom = max(currentZoom - 0.1, 0.5)
        webView.pageZoom = currentZoom
    }

    func resetZoom() {
        currentZoom = 1.0
        webView.pageZoom = 1.0
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    // MARK: - WKUIDelegate

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        if let window {
            panel.beginSheetModal(for: window) { response in
                completionHandler(response == .OK ? panel.urls : nil)
            }
        } else {
            let response = panel.runModal()
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "Prota"
        alert.informativeText = message
        alert.addButton(withTitle: "好")
        if let window {
            alert.beginSheetModal(for: window) { _ in completionHandler() }
        } else {
            alert.runModal()
            completionHandler()
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = "Prota"
        alert.informativeText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        if let window {
            alert.beginSheetModal(for: window) { response in
                completionHandler(response == .alertFirstButtonReturn)
            }
        } else {
            completionHandler(alert.runModal() == .alertFirstButtonReturn)
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = prompt
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        input.stringValue = defaultText ?? ""
        alert.accessoryView = input
        alert.window.initialFirstResponder = input
        if let window {
            alert.beginSheetModal(for: window) { response in
                completionHandler(response == .alertFirstButtonReturn ? input.stringValue : nil)
            }
        } else {
            completionHandler(alert.runModal() == .alertFirstButtonReturn ? input.stringValue : nil)
        }
    }

    // MARK: - WKNavigationDelegate

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        if let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased(),
           (scheme == "http" || scheme == "https"),
           navigationAction.navigationType == .linkActivated,
           let host = url.host?.lowercased(),
           host != "127.0.0.1" && host != "localhost" && host != "::1" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if let httpResponse = navigationResponse.response as? HTTPURLResponse,
           let disposition = httpResponse.value(forHTTPHeaderField: "Content-Disposition")?.lowercased(),
           disposition.contains("attachment") {
            decisionHandler(.download)
            return
        }
        if !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
        activeDownloads[ObjectIdentifier(download)] = download
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
        activeDownloads[ObjectIdentifier(download)] = download
    }

    // MARK: - WKDownloadDelegate

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename.isEmpty ? "download" : suggestedFilename
        if let downloadsDir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first {
            panel.directoryURL = downloadsDir
        }
        let finish: (NSApplication.ModalResponse) -> Void = { response in
            guard response == .OK, let targetURL = panel.url else {
                completionHandler(nil)
                return
            }
            if FileManager.default.fileExists(atPath: targetURL.path) {
                try? FileManager.default.removeItem(at: targetURL)
            }
            completionHandler(targetURL)
        }
        if let window {
            panel.beginSheetModal(for: window, completionHandler: finish)
        } else {
            finish(panel.runModal())
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        activeDownloads.removeValue(forKey: ObjectIdentifier(download))
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        activeDownloads.removeValue(forKey: ObjectIdentifier(download))
    }
}

final class ProtaHostDelegate: NSObject, NSApplicationDelegate {
    private static let reopenNotification = Notification.Name("app.prota.reopen")

    let productDir: String
    let cacheDir: String
    let testUi: Bool
    let noOpen: Bool

    private var statusItem: NSStatusItem?
    private var statusMenuItem: NSMenuItem?
    private var openMenuItem: NSMenuItem?
    private var openBrowserMenuItem: NSMenuItem?
    private var restartMenuItem: NSMenuItem?
    private var windowController: ProtaWindowController?
    private var launchServer: LaunchHTTPServer?
    private var launchServerGeneration: Int = 0
    private var servicesReady = false

    private var currentPlan: LaunchPlan?
    private var bridgeService: ManagedService?
    private var agentService: ManagedService?
    private var isStarting = false
    private var isQuitting = false

    private var sigtermSource: DispatchSourceSignal?
    private var sigintSource: DispatchSourceSignal?

    override init() {
        let env = ProcessInfo.processInfo.environment
        let bundleURL = Bundle.main.bundleURL.resolvingSymlinksInPath()
        let bundledAppDir = bundleURL.appendingPathComponent("Contents/Resources/app").path
        if FileManager.default.fileExists(atPath: (bundledAppDir as NSString).appendingPathComponent("scripts/desktop-launcher.mjs")) {
            // Standalone full-app mode: product resources are embedded inside Contents/Resources/app
            productDir = bundledAppDir
        } else if bundleURL.pathExtension == "app" {
            // Dev-shell mode (Protadev.app): product sources live next to the .app bundle
            productDir = bundleURL.deletingLastPathComponent().path
        } else {
            let execURL = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
            productDir = execURL
                .deletingLastPathComponent()
                .deletingLastPathComponent()
                .deletingLastPathComponent()
                .deletingLastPathComponent()
                .path
        }
        if let override = env["PROTA_LAUNCHER_CACHE_DIR"], !override.isEmpty {
            cacheDir = override
        } else {
            cacheDir = (NSHomeDirectory() as NSString).appendingPathComponent("Library/Caches/Prota")
        }
        testUi = env["PROTA_LAUNCHER_TEST_UI"] == "1"
        noOpen = env["PROTA_NO_OPEN"] == "1"
        super.init()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let iconPath = Bundle.main.path(forResource: "Prota", ofType: "icns"),
           let icon = NSImage(contentsOfFile: iconPath) {
            NSApp.applicationIconImage = icon
        }
        NSApp.setActivationPolicy(testUi ? .accessory : .regular)

        // 单实例守卫: 已有同目录 Prota.app 运行时, 通知它打开工作台后直接退出
        if !testUi, let existing = findExistingInstance() {
            _ = existing
            DistributedNotificationCenter.default().post(
                name: Self.reopenNotification,
                object: productDir
            )
            NSApp.terminate(nil)
            return
        }

        DistributedNotificationCenter.default().addObserver(
            self,
            selector: #selector(handleReopenNotification(_:)),
            name: Self.reopenNotification,
            object: productDir
        )

        installSignalHandlers()

        if !testUi {
            setupMainMenu()
            setupStatusBar()
        }

        startBootstrapAndServices(openBrowserAfter: !noOpen)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openWorkspace()
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        isQuitting = true
        launchServer?.stop()
        launchServer = nil
        stopManagedServices()
    }

    private func findExistingInstance() -> NSRunningApplication? {
        let myPid = ProcessInfo.processInfo.processIdentifier
        let myBundleURL = Bundle.main.bundleURL.resolvingSymlinksInPath()
        let myBundleID = Bundle.main.bundleIdentifier ?? "app.prota.launcher"
        for app in NSWorkspace.shared.runningApplications {
            guard app.processIdentifier != myPid else { continue }
            guard app.bundleIdentifier == myBundleID else { continue }
            if let otherURL = app.bundleURL?.resolvingSymlinksInPath(), otherURL == myBundleURL {
                return app
            }
        }
        return nil
    }

    @objc private func handleReopenNotification(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in
            self?.openWorkspace()
        }
    }

    private func installSignalHandlers() {
        signal(SIGTERM, SIG_IGN)
        signal(SIGINT, SIG_IGN)

        let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        term.setEventHandler { NSApp.terminate(nil) }
        term.resume()
        sigtermSource = term

        let intr = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
        intr.setEventHandler { NSApp.terminate(nil) }
        intr.resume()
        sigintSource = intr
    }

    private func makeMenuBarTemplateIcon() -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let image = NSImage(size: size, flipped: false) { rect in
            // Exact geometry from portal/favicon.svg (without sparkle), optically sized to ~13pt height inside 18x18
            let targetHeight: CGFloat = 13.0
            let scale = targetHeight / 52.0
            let dx = rect.minX + (rect.width - 66.0 * scale) / 2.0
            let dy = rect.minY + (rect.height - 64.0 * scale) / 2.0

            func pt(_ x: CGFloat, _ y: CGFloat) -> NSPoint {
                NSPoint(x: dx + x * scale, y: dy + (64.0 - y) * scale)
            }

            // 1) Original P + dog head cutout (even-odd)
            let body = NSBezierPath()
            body.windingRule = .evenOdd

            // M8 58V6h23c17 0 27 9 27 23 0 15-10 23-27 23H21v6H8Z
            body.move(to: pt(8, 58))
            body.line(to: pt(8, 6))
            body.line(to: pt(31, 6))
            body.curve(to: pt(58, 29), controlPoint1: pt(48, 6), controlPoint2: pt(58, 15))
            body.curve(to: pt(31, 52), controlPoint1: pt(58, 44), controlPoint2: pt(48, 52))
            body.line(to: pt(21, 52))
            body.line(to: pt(21, 58))
            body.close()

            // M20 19 26 11l5 7c2-1 5-1 7 0l6-7 5 9c3 3 5 7 5 12 0 10-8 17-19 17s-19-7-19-17c0-5 1-9 4-13Z
            body.move(to: pt(20, 19))
            body.line(to: pt(26, 11))
            body.line(to: pt(31, 18))
            body.curve(to: pt(38, 18), controlPoint1: pt(33, 17), controlPoint2: pt(36, 17))
            body.line(to: pt(44, 11))
            body.line(to: pt(49, 20))
            body.curve(to: pt(54, 32), controlPoint1: pt(52, 23), controlPoint2: pt(54, 27))
            body.curve(to: pt(35, 49), controlPoint1: pt(54, 42), controlPoint2: pt(46, 49))
            body.curve(to: pt(16, 32), controlPoint1: pt(24, 49), controlPoint2: pt(16, 42))
            body.curve(to: pt(20, 19), controlPoint1: pt(16, 27), controlPoint2: pt(17, 23))
            body.close()

            NSColor.black.setFill()
            body.fill()

            // 2) Original eyes: cx=29,42 cy=31 r=2.4
            for cx in [CGFloat(29.0), CGFloat(42.0)] {
                let er: CGFloat = 2.4 * scale
                let c = pt(cx, 31.0)
                NSBezierPath(ovalIn: NSRect(x: c.x - er, y: c.y - er, width: er * 2, height: er * 2)).fill()
            }

            // 3) Original nose: M31 37c0-2 2-3 4-3s4 1 4 3c0 2-2 4-4 4s-4-2-4-4Z
            let nose = NSBezierPath()
            nose.move(to: pt(31, 37))
            nose.curve(to: pt(35, 34), controlPoint1: pt(31, 35), controlPoint2: pt(33, 34))
            nose.curve(to: pt(39, 37), controlPoint1: pt(37, 34), controlPoint2: pt(39, 35))
            nose.curve(to: pt(35, 41), controlPoint1: pt(39, 39), controlPoint2: pt(37, 41))
            nose.curve(to: pt(31, 37), controlPoint1: pt(33, 41), controlPoint2: pt(31, 39))
            nose.close()
            nose.fill()

            return true
        }
        image.isTemplate = true
        return image
    }

    private func setupStatusBar() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = item.button {
            button.image = makeMenuBarTemplateIcon()
            button.toolTip = "Prota"
        }

        let menu = NSMenu()
        let statusEntry = NSMenuItem(title: "Prota · 准备中…", action: nil, keyEquivalent: "")
        statusEntry.isEnabled = false
        menu.addItem(statusEntry)

        let openEntry = NSMenuItem(title: "打开工作台", action: #selector(openWorkspaceAction), keyEquivalent: "o")
        openEntry.target = self
        openEntry.isEnabled = false
        menu.addItem(openEntry)

        let openBrowserEntry = NSMenuItem(title: "在浏览器中打开", action: #selector(openInBrowserAction), keyEquivalent: "")
        openBrowserEntry.target = self
        openBrowserEntry.isEnabled = false
        menu.addItem(openBrowserEntry)

        let restartEntry = NSMenuItem(title: "重启服务", action: #selector(restartServicesAction), keyEquivalent: "r")
        restartEntry.target = self
        restartEntry.isEnabled = false
        menu.addItem(restartEntry)

        menu.addItem(NSMenuItem.separator())

        let quitEntry = NSMenuItem(title: "退出 Prota", action: #selector(quitAction), keyEquivalent: "q")
        quitEntry.target = self
        menu.addItem(quitEntry)

        item.menu = menu
        statusItem = item
        statusMenuItem = statusEntry
        openMenuItem = openEntry
        openBrowserMenuItem = openBrowserEntry
        restartMenuItem = restartEntry
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // Prota 应用菜单
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu(title: "Prota")
        let aboutItem = NSMenuItem(title: "关于 Prota", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(aboutItem)
        appMenu.addItem(NSMenuItem.separator())
        let restartItem = NSMenuItem(title: "重启服务", action: #selector(restartServicesAction), keyEquivalent: "")
        restartItem.target = self
        appMenu.addItem(restartItem)
        appMenu.addItem(NSMenuItem.separator())
        let hideItem = NSMenuItem(title: "隐藏 Prota", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(hideItem)
        let hideOthersItem = NSMenuItem(title: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthersItem.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(hideOthersItem)
        appMenu.addItem(NSMenuItem(title: "全部显示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: ""))
        appMenu.addItem(NSMenuItem.separator())
        let quitItem = NSMenuItem(title: "退出 Prota", action: #selector(quitAction), keyEquivalent: "q")
        quitItem.target = self
        appMenu.addItem(quitItem)
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        // 文件菜单
        let fileMenuItem = NSMenuItem()
        let fileMenu = NSMenu(title: "文件")
        let openWindowItem = NSMenuItem(title: "打开工作台", action: #selector(openWorkspaceAction), keyEquivalent: "o")
        openWindowItem.target = self
        fileMenu.addItem(openWindowItem)
        let openBrowserItem = NSMenuItem(title: "在浏览器中打开", action: #selector(openInBrowserAction), keyEquivalent: "O")
        openBrowserItem.target = self
        openBrowserItem.keyEquivalentModifierMask = [.command, .shift]
        fileMenu.addItem(openBrowserItem)
        fileMenu.addItem(NSMenuItem.separator())
        fileMenu.addItem(NSMenuItem(title: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"))
        fileMenuItem.submenu = fileMenu
        mainMenu.addItem(fileMenuItem)

        // 编辑菜单 (保障 Cmd+C/V/X/A/Z 在 WKWebView 内正常工作)
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(NSMenuItem(title: "撤销", action: Selector(("undo:")), keyEquivalent: "z"))
        let redoItem = NSMenuItem(title: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        redoItem.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(redoItem)
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(NSMenuItem(title: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        editMenu.addItem(NSMenuItem(title: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        editMenu.addItem(NSMenuItem(title: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        editMenu.addItem(NSMenuItem(title: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        // 视图菜单
        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "视图")
        let reloadItem = NSMenuItem(title: "重新加载", action: #selector(reloadWorkspaceAction), keyEquivalent: "r")
        reloadItem.target = self
        viewMenu.addItem(reloadItem)
        viewMenu.addItem(NSMenuItem.separator())
        let zoomInItem = NSMenuItem(title: "放大", action: #selector(zoomInAction), keyEquivalent: "+")
        zoomInItem.target = self
        viewMenu.addItem(zoomInItem)
        let zoomOutItem = NSMenuItem(title: "缩小", action: #selector(zoomOutAction), keyEquivalent: "-")
        zoomOutItem.target = self
        viewMenu.addItem(zoomOutItem)
        let resetZoomItem = NSMenuItem(title: "实际大小", action: #selector(resetZoomAction), keyEquivalent: "0")
        resetZoomItem.target = self
        viewMenu.addItem(resetZoomItem)
        viewMenu.addItem(NSMenuItem.separator())
        let fullScreenItem = NSMenuItem(title: "切换全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreenItem.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(fullScreenItem)
        viewMenuItem.submenu = viewMenu
        mainMenu.addItem(viewMenuItem)

        // 窗口菜单
        let windowMenuItem = NSMenuItem()
        let windowMenu = NSMenu(title: "窗口")
        windowMenu.addItem(NSMenuItem(title: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m"))
        windowMenu.addItem(NSMenuItem(title: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: ""))
        windowMenuItem.submenu = windowMenu
        mainMenu.addItem(windowMenuItem)

        NSApp.mainMenu = mainMenu
        NSApp.windowsMenu = windowMenu
    }

    private func ensureWindowController() -> ProtaWindowController {
        if let existing = windowController {
            return existing
        }
        let controller = ProtaWindowController()
        windowController = controller
        return controller
    }

    private func showInWindow(url: URL, forceReload: Bool = false) {
        let controller = ensureWindowController()
        controller.showAndLoad(url: url, forceReload: forceReload)
    }

    private func setMenuStatus(_ text: String, ready: Bool) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.statusMenuItem?.title = text
            self.openMenuItem?.title = ready ? "打开工作台" : "查看启动进度"
            self.openMenuItem?.isEnabled = ready || self.launchServer?.urlString != nil
            self.openBrowserMenuItem?.isEnabled = ready || self.launchServer?.urlString != nil
            self.restartMenuItem?.isEnabled = !self.isStarting
        }
    }

    private func currentTargetURL() -> URL? {
        if !servicesReady, let launchUrlString = launchServer?.urlString, let launchUrl = URL(string: launchUrlString) {
            return launchUrl
        }
        let port = currentPlan?.bridgePort ?? Int(ProcessInfo.processInfo.environment["READIFY_PORT"] ?? "8080") ?? 8080
        let urlString = currentPlan?.portalUrl ?? "http://127.0.0.1:\(port)/portal/index.html"
        return URL(string: urlString)
    }

    @objc private func openWorkspaceAction() {
        openWorkspace()
    }

    @objc private func openInBrowserAction() {
        if let url = currentTargetURL() {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func reloadWorkspaceAction() {
        windowController?.reloadPage()
    }

    @objc private func zoomInAction() {
        windowController?.zoomIn()
    }

    @objc private func zoomOutAction() {
        windowController?.zoomOut()
    }

    @objc private func resetZoomAction() {
        windowController?.resetZoom()
    }

    private func openWorkspace() {
        if let url = currentTargetURL() {
            showInWindow(url: url)
        }
    }

    @objc private func restartServicesAction() {
        guard !isStarting else { return }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            if let agentUrl = self.currentPlan?.agentHealthUrl,
               let health = self.fetchHealth(agentUrl),
               (health.activeRuns ?? 0) > 0 {
                DispatchQueue.main.async {
                    let alert = NSAlert()
                    alert.messageText = "Prota 正在生成内容"
                    alert.informativeText = "请等待当前任务完成后再重启服务。"
                    alert.addButton(withTitle: "好")
                    alert.runModal()
                }
                return
            }
            self.setMenuStatus("Prota · 正在重启…", ready: false)
            self.stopManagedServices()
            DispatchQueue.main.async {
                self.startBootstrapAndServices(openBrowserAfter: false, restart: true)
            }
        }
    }

    @objc private func quitAction() {
        NSApp.terminate(nil)
    }

    private func stopManagedServices() {
        let group = DispatchGroup()
        let b = bridgeService
        let a = agentService
        bridgeService = nil
        agentService = nil
        if let b {
            group.enter()
            DispatchQueue.global(qos: .userInitiated).async { b.stop(); group.leave() }
        }
        if let a {
            group.enter()
            DispatchQueue.global(qos: .userInitiated).async { a.stop(); group.leave() }
        }
        group.wait()
    }

    private func ensureLaunchServer(logPath: String) -> LaunchHTTPServer {
        if let existing = launchServer, existing.urlString != nil {
            existing.update(state: "preparing", step: 1, title: "正在准备 Prota", detail: "正在准备基础组件…", url: nil)
            return existing
        }
        let portalDir = (productDir as NSString).appendingPathComponent("portal")
        let server = LaunchHTTPServer(portalDir: portalDir, logPath: logPath)
        server.onRetry = { [weak self] in
            guard let self, !self.isStarting else { return }
            self.startBootstrapAndServices(openBrowserAfter: false)
        }
        _ = server.start()
        launchServerGeneration += 1
        launchServer = server
        return server
    }

    private func scheduleStopLaunchServer(delay: TimeInterval) {
        let gen = launchServerGeneration
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self, self.launchServerGeneration == gen, !self.isStarting, self.servicesReady else { return }
            self.launchServer?.stop()
            self.launchServer = nil
        }
    }

    private func startBootstrapAndServices(openBrowserAfter: Bool, restart: Bool = false) {
        isStarting = true
        servicesReady = false
        let fm = FileManager.default
        try? fm.createDirectory(atPath: cacheDir, withIntermediateDirectories: true)
        let logPath = (cacheDir as NSString).appendingPathComponent("launcher.log")
        let server = ensureLaunchServer(logPath: logPath)
        setMenuStatus("Prota · 准备中…", ready: false)

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            let fm = FileManager.default
            let statusPath = (self.cacheDir as NSString).appendingPathComponent("launch-\(UUID().uuidString).json")
            let planPath = statusPath + ".plan.json"
            fm.createFile(atPath: logPath, contents: nil)
            let logHandle = FileHandle(forWritingAtPath: logPath)

            let worker = Process()
            worker.executableURL = URL(fileURLWithPath: "/bin/bash")
            worker.arguments = [(self.productDir as NSString).appendingPathComponent("scripts/bootstrap-macos.sh"), self.productDir, statusPath]
            var env = ProcessInfo.processInfo.environment
            if !self.testUi {
                env["PROTA_HOST_MANAGED"] = "1"
            }
            if restart { env["PROTA_RESTART_SERVICES"] = "1" }
            worker.environment = env
            if let logHandle {
                worker.standardOutput = logHandle
                worker.standardError = logHandle
            }

            var lastError: String?
            var recordedUi = false
            var launchPageOpened = server.hadRecentClient(within: 2.5)

            let readStatus = {
                guard let data = try? Data(contentsOf: URL(fileURLWithPath: statusPath)),
                      let st = try? JSONDecoder().decode(LaunchStatus.self, from: data) else { return }
                if st.state == "error" {
                    lastError = st.detail
                }
                if st.show == true || st.step != nil {
                    server.update(
                        state: st.state == "error" ? "error" : "preparing",
                        step: st.step,
                        title: st.title,
                        detail: st.detail
                    )
                    if st.show == true && !launchPageOpened {
                        launchPageOpened = true
                        if openBrowserAfter && !self.testUi, let urlStr = server.urlString, let url = URL(string: urlStr) {
                            DispatchQueue.main.async { [weak self] in
                                self?.showInWindow(url: url, forceReload: true)
                            }
                        }
                    }
                    if self.testUi && !recordedUi && st.show == true {
                        recordedUi = true
                        try? fm.copyItem(atPath: statusPath, toPath: statusPath + ".ui")
                    }
                }
            }

            do {
                try worker.run()
            } catch {
                try? logHandle?.close()
                self.handleBootstrapFailure("无法启动准备脚本：\(error.localizedDescription)", openBrowserAfter: openBrowserAfter)
                return
            }

            while worker.isRunning {
                readStatus()
                Thread.sleep(forTimeInterval: 0.2)
            }
            readStatus()
            try? logHandle?.close()

            if self.testUi {
                try? fm.copyItem(atPath: statusPath, toPath: statusPath + ".result")
            }

            if worker.terminationStatus != 0 || lastError != nil {
                let msg = lastError ?? "准备流程异常退出（状态码 \(worker.terminationStatus)）。"
                if self.testUi {
                    fputs("Prota preparation failed: \(msg)\n", stderr)
                    DispatchQueue.main.async {
                        self.launchServer?.stop()
                        self.launchServer = nil
                        NSApp.terminate(nil)
                    }
                    exit(1)
                }
                self.handleBootstrapFailure(msg, openBrowserAfter: openBrowserAfter)
                return
            }

            // 测试模式沿用原有一次性退出语义
            if self.testUi {
                try? fm.removeItem(atPath: statusPath)
                DispatchQueue.main.async {
                    self.launchServer?.stop()
                    self.launchServer = nil
                    NSApp.terminate(nil)
                }
                return
            }

            // 读取启动清单并由宿主直接拉起两个子进程
            guard let planData = try? Data(contentsOf: URL(fileURLWithPath: planPath)),
                  let plan = try? JSONDecoder().decode(LaunchPlan.self, from: planData) else {
                self.handleBootstrapFailure("未生成有效的服务启动清单。", openBrowserAfter: openBrowserAfter)
                return
            }
            try? fm.removeItem(atPath: statusPath)
            try? fm.removeItem(atPath: planPath)

            self.currentPlan = plan
            server.update(state: "preparing", step: 4, title: "打开工作台", detail: "正在启动本机服务…")
            let bridge = ManagedService(name: "bridge", spec: plan.bridge, root: plan.root, env: plan.env)
            let agent = ManagedService(name: "agent", spec: plan.agent, root: plan.root, env: plan.env)

            let onFail: (String) -> Void = { [weak self] svcName in
                guard let self, !self.isQuitting else { return }
                self.setMenuStatus("Prota · \(svcName) 异常", ready: false)
            }
            bridge.onUnexpectedFailure = onFail
            agent.onUnexpectedFailure = onFail

            do {
                if plan.bridge.reuse != true { try bridge.start() }
                if plan.agent.reuse != true { try agent.start() }
            } catch {
                bridge.stop()
                agent.stop()
                self.handleBootstrapFailure("无法启动本机服务：\(error.localizedDescription)", openBrowserAfter: openBrowserAfter)
                return
            }

            self.bridgeService = plan.bridge.reuse == true ? nil : bridge
            self.agentService = plan.agent.reuse == true ? nil : agent

            // 等待健康检查就绪
            var ready = false
            for _ in 0..<60 {
                if self.isQuitting { return }
                if let bHealth = self.fetchHealth(plan.bridgeHealthUrl),
                   let aHealth = self.fetchHealth(plan.agentHealthUrl),
                   bHealth.installation == plan.identity,
                   bHealth.build == plan.bridgeBuild,
                   aHealth.installation == plan.identity,
                   aHealth.build == plan.agentBuild {
                    ready = true
                    break
                }
                Thread.sleep(forTimeInterval: 0.5)
            }

            if !ready {
                self.stopManagedServices()
                self.handleBootstrapFailure("本机服务未能就绪，请检查日志后重试。", openBrowserAfter: openBrowserAfter)
                return
            }

            self.isStarting = false
            self.servicesReady = true
            let hasActiveLaunchTab = server.hadRecentClient(within: 2.5)
            server.update(state: "ready", step: 4, title: "正在进入工作台", detail: "本机服务已就绪。", url: plan.portalUrl)

            DispatchQueue.main.async {
                self.setMenuStatus("Prota · 运行中", ready: true)
                if openBrowserAfter && !hasActiveLaunchTab {
                    self.openWorkspace()
                }
                self.scheduleStopLaunchServer(delay: 4.0)
            }
        }
    }

    private func handleBootstrapFailure(_ detail: String, openBrowserAfter: Bool) {
        isStarting = false
        servicesReady = false
        launchServer?.update(state: "error", title: "启动未完成", detail: detail)
        setMenuStatus("Prota · 启动失败", ready: false)
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if !self.testUi && !self.noOpen,
               let server = self.launchServer,
               !server.hadRecentClient(within: 2.5),
               let urlStr = server.urlString,
               let url = URL(string: urlStr) {
                self.showInWindow(url: url, forceReload: true)
            }
        }
    }

    private func fetchHealth(_ urlString: String) -> HealthResponse? {
        guard let url = URL(string: urlString) else { return nil }
        let sem = DispatchSemaphore(value: 0)
        var decoded: HealthResponse?
        var req = URLRequest(url: url, timeoutInterval: 1.2)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: req) { data, response, _ in
            if let http = response as? HTTPURLResponse, http.statusCode == 200, let data {
                decoded = try? JSONDecoder().decode(HealthResponse.self, from: data)
            }
            sem.signal()
        }.resume()
        _ = sem.wait(timeout: .now() + 1.5)
        return decoded
    }
}

let app = NSApplication.shared
let delegate = ProtaHostDelegate()
app.delegate = delegate
app.run()
