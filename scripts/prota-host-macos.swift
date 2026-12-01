import AppKit
import Foundation

// Prota macOS 常驻菜单栏宿主
// 职责:
//   1. 单实例守卫: 再次双击 Prota.app 时直接唤起浏览器工作台
//   2. 准备阶段: 调用 scripts/bootstrap-macos.sh (PROTA_HOST_MANAGED=1) 校验/安装运行时与依赖, 必要时展示准备窗口
//   3. 托管阶段: 以非 detached 子进程拉起 bridge.py 和 agent-server.mjs, 构成单一进程树
//   4. 生死绑定: 退出时优雅关闭子进程, 并通过 stdin pipe 保证宿主异常死亡时不留孤儿进程
//
// 编译:
//   swiftc -O scripts/prota-host-macos.swift -o Prota.app/Contents/MacOS/Prota
//   codesign --force --deep --sign - Prota.app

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

final class ProgressWindowController {
    let window: NSWindow
    let titleLabel: NSTextField
    let detailLabel: NSTextField
    let stepsLabel: NSTextField
    let progress: NSProgressIndicator

    init() {
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 520, height: 255),
            styleMask: [.titled],
            backing: .buffered,
            defer: false
        )
        window.title = "Prota"
        window.center()

        titleLabel = NSTextField(labelWithString: "正在准备 Prota")
        titleLabel.frame = NSRect(x: 32, y: 191, width: 456, height: 30)
        titleLabel.font = NSFont.boldSystemFont(ofSize: 21)

        detailLabel = NSTextField(wrappingLabelWithString: "")
        detailLabel.frame = NSRect(x: 32, y: 118, width: 456, height: 55)
        detailLabel.font = NSFont.systemFont(ofSize: 14)

        stepsLabel = NSTextField(labelWithString: "运行环境  →  Python 环境  →  产品依赖  →  打开工作台")
        stepsLabel.frame = NSRect(x: 32, y: 66, width: 456, height: 24)
        stepsLabel.font = NSFont.systemFont(ofSize: 12)
        stepsLabel.textColor = NSColor.secondaryLabelColor

        progress = NSProgressIndicator(frame: NSRect(x: 32, y: 100, width: 456, height: 6))
        progress.isIndeterminate = true
        progress.startAnimation(nil)

        if let contentView = window.contentView {
            contentView.addSubview(titleLabel)
            contentView.addSubview(detailLabel)
            contentView.addSubview(stepsLabel)
            contentView.addSubview(progress)
        }
    }

    func update(title: String?, detail: String?, step: Int?, show: Bool) {
        if let title, !title.isEmpty { titleLabel.stringValue = title }
        if let detail { detailLabel.stringValue = detail }
        if let step {
            stepsLabel.stringValue = "第 \(step)/4 步 · 运行环境 → Python → 产品依赖 → 工作台"
        }
        if show {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
    }

    func hide() {
        window.orderOut(nil)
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
    private var restartMenuItem: NSMenuItem?
    private var progressUI: ProgressWindowController?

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
        if bundleURL.pathExtension == "app" {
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
        if let icon = NSImage(contentsOfFile: (productDir as NSString).appendingPathComponent("Prota.app/Contents/Resources/Prota.icns")) {
            NSApp.applicationIconImage = icon
        }
        NSApp.setActivationPolicy(.accessory)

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
            setupStatusBar()
        }

        progressUI = ProgressWindowController()
        startBootstrapAndServices(openBrowserAfter: !noOpen)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openWorkspace()
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        isQuitting = true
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
            // Exact geometry from portal/favicon.svg (without sparkle), centered in 18x18
            let scale = min(rect.width, rect.height) / 60.0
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
        restartMenuItem = restartEntry
    }

    private func setMenuStatus(_ text: String, ready: Bool) {
        DispatchQueue.main.async { [weak self] in
            self?.statusMenuItem?.title = text
            self?.openMenuItem?.isEnabled = ready
            self?.restartMenuItem?.isEnabled = !self!.isStarting
        }
    }

    @objc private func openWorkspaceAction() {
        openWorkspace()
    }

    private func openWorkspace() {
        let port = currentPlan?.bridgePort ?? Int(ProcessInfo.processInfo.environment["READIFY_PORT"] ?? "8080") ?? 8080
        let urlString = currentPlan?.portalUrl ?? "http://127.0.0.1:\(port)/portal/index.html"
        if let url = URL(string: urlString) {
            NSWorkspace.shared.open(url)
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
                self.startBootstrapAndServices(openBrowserAfter: false)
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

    private func startBootstrapAndServices(openBrowserAfter: Bool) {
        isStarting = true
        setMenuStatus("Prota · 准备中…", ready: false)

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            let fm = FileManager.default
            try? fm.createDirectory(atPath: self.cacheDir, withIntermediateDirectories: true)
            let statusPath = (self.cacheDir as NSString).appendingPathComponent("launch-\(UUID().uuidString).json")
            let planPath = statusPath + ".plan.json"
            let logPath = (self.cacheDir as NSString).appendingPathComponent("launcher.log")
            fm.createFile(atPath: logPath, contents: nil)
            let logHandle = FileHandle(forWritingAtPath: logPath)

            let worker = Process()
            worker.executableURL = URL(fileURLWithPath: "/bin/bash")
            worker.arguments = [(self.productDir as NSString).appendingPathComponent("scripts/bootstrap-macos.sh"), self.productDir, statusPath]
            var env = ProcessInfo.processInfo.environment
            if !self.testUi {
                env["PROTA_HOST_MANAGED"] = "1"
            }
            worker.environment = env
            if let logHandle {
                worker.standardOutput = logHandle
                worker.standardError = logHandle
            }

            var lastError: String?
            var recordedUi = false

            let readStatus = {
                guard let data = try? Data(contentsOf: URL(fileURLWithPath: statusPath)),
                      let st = try? JSONDecoder().decode(LaunchStatus.self, from: data) else { return }
                if st.state == "error" {
                    lastError = st.detail
                }
                DispatchQueue.main.sync {
                    if st.show == true || st.step != nil {
                        self.progressUI?.update(
                            title: st.title,
                            detail: st.detail,
                            step: st.step,
                            show: st.show == true
                        )
                        if self.testUi && !recordedUi && self.progressUI?.window.isVisible == true {
                            recordedUi = true
                            try? fm.copyItem(atPath: statusPath, toPath: statusPath + ".ui")
                        }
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
                    DispatchQueue.main.async { NSApp.terminate(nil) }
                    exit(1)
                }
                self.handleBootstrapFailure(msg, openBrowserAfter: openBrowserAfter)
                return
            }

            // 测试模式沿用原有一次性退出语义
            if self.testUi {
                try? fm.removeItem(atPath: statusPath)
                DispatchQueue.main.async {
                    self.progressUI?.hide()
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
            let bridge = ManagedService(name: "bridge", spec: plan.bridge, root: plan.root, env: plan.env)
            let agent = ManagedService(name: "agent", spec: plan.agent, root: plan.root, env: plan.env)

            let onFail: (String) -> Void = { [weak self] svcName in
                guard let self, !self.isQuitting else { return }
                self.setMenuStatus("Prota · \(svcName) 异常", ready: false)
            }
            bridge.onUnexpectedFailure = onFail
            agent.onUnexpectedFailure = onFail

            do {
                try bridge.start()
                try agent.start()
            } catch {
                bridge.stop()
                agent.stop()
                self.handleBootstrapFailure("无法启动本机服务：\(error.localizedDescription)", openBrowserAfter: openBrowserAfter)
                return
            }

            self.bridgeService = bridge
            self.agentService = agent

            // 等待健康检查就绪
            var ready = false
            for _ in 0..<60 {
                if self.isQuitting { return }
                if let bHealth = self.fetchHealth(plan.bridgeHealthUrl),
                   let aHealth = self.fetchHealth(plan.agentHealthUrl),
                   bHealth.installation == plan.identity,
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
            DispatchQueue.main.async {
                self.progressUI?.hide()
                self.setMenuStatus("Prota · 运行中", ready: true)
                if openBrowserAfter {
                    self.openWorkspace()
                }
            }
        }
    }

    private func handleBootstrapFailure(_ detail: String, openBrowserAfter: Bool) {
        isStarting = false
        setMenuStatus("Prota · 启动失败", ready: false)
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.progressUI?.hide()
            let alert = NSAlert()
            alert.messageText = "Prota 暂时无法启动"
            alert.informativeText = "\(detail)\n诊断日志保存在 Library/Caches/Prota/launcher.log。"
            alert.addButton(withTitle: "重试")
            alert.addButton(withTitle: "退出")
            NSApp.activate(ignoringOtherApps: true)
            if alert.runModal() == .alertFirstButtonReturn {
                self.startBootstrapAndServices(openBrowserAfter: openBrowserAfter)
            } else {
                NSApp.terminate(nil)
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
