import SwiftUI
import AppKit
import CryptoKit
import Foundation

struct Catalog: Codable {
    let schema: Int
    let app: String
    let release: Release
}
struct Release: Codable {
    let version: String
    let channel: String
    let state: String
    let platforms: [String: Asset]
}
struct Asset: Codable {
    let name: String
    let url: URL
    let sha256: String
    let bytes: Int64
}
enum LauncherError: LocalizedError {
    case invalid(String)
    var errorDescription: String? { if case let .invalid(reason) = self { return reason }; return nil }
}
let catalogURL = URL(string:"https://becksploder2.github.io/wolfpack-studios/updates/simscraft.json")!
let downloadsURL = URL(string:"https://becksploder2.github.io/wolfpack-studios/downloads/#simscraft")!
let fm = FileManager.default
let root = fm.homeDirectoryForCurrentUser.appendingPathComponent("Applications/Wolfpack Studios/SimsCraft", isDirectory: true)

#if arch(arm64)
let platform = "macos-arm64"
let packageName = "SimsCraft-macOS-Apple-Silicon.zip"
#else
let platform = "macos-x64"
let packageName = "SimsCraft-macOS-Intel.zip"
#endif

func validVersion(_ s: String) -> Bool {
    s.range(of: #"^\d{4}\.\d{2}\.\d{2}$"#, options: .regularExpression) != nil
}
func validated(_ c: Catalog) throws -> Asset {
    guard c.schema == 1, c.app == "simscraft", c.release.state == "published", c.release.channel == "alpha",
          validVersion(c.release.version), let a = c.release.platforms[platform],
          a.name == packageName, a.sha256.range(of: #"^[a-f0-9]{64}$"#,options:.regularExpression) != nil,
          a.bytes > 0, a.bytes <= 1_073_741_824, a.url.scheme == "https", a.url.host == "github.com",
          a.url.user == nil, a.url.password == nil, a.url.port == nil, a.url.query == nil, a.url.fragment == nil,
          a.url.path.range(of: #"^/Becksploder2/simcraft-studio-mac/releases/download/[A-Za-z0-9.-]+/[A-Za-z0-9.-]+\.zip$"#, options:.regularExpression) != nil,
          a.url.lastPathComponent == a.name else { throw LauncherError.invalid("Invalid or untrusted update catalog.") }
    return a
}
func installed() -> (String, URL)? {
    guard let dirs = try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.isDirectoryKey,.isSymbolicLinkKey]) else { return nil }
    for dir in dirs.sorted(by: {$0.lastPathComponent > $1.lastPathComponent}) where validVersion(dir.lastPathComponent) {
        guard let v = try? dir.resourceValues(forKeys:[.isDirectoryKey,.isSymbolicLinkKey]), v.isDirectory == true, v.isSymbolicLink != true else {continue}
        let app = dir.appendingPathComponent("Simscraft Studio.app", isDirectory:true)
        if fm.isExecutableFile(atPath:app.appendingPathComponent("Contents/MacOS/SimscraftStudio").path) {return (dir.lastPathComponent,app)}
    }
    return nil
}
func hashFile(_ url:URL) throws -> String {
    let h = try FileHandle(forReadingFrom:url)
    defer {try? h.close()}
    var digest = SHA256()
    while let chunk = try h.read(upToCount:1_048_576), !chunk.isEmpty { digest.update(data:chunk) }
    return digest.finalize().map {String(format:"%02x",$0)}.joined()
}
func run(_ path:String, _ args:[String]) throws -> String {
    let p = Process(); p.executableURL = URL(fileURLWithPath:path); p.arguments = args
    let pipe = Pipe();p.standardOutput = pipe;p.standardError = FileHandle.nullDevice
    try p.run()
    let data = pipe.fileHandleForReading.readDataToEndOfFile(); p.waitUntilExit()
    guard p.terminationStatus == 0 else { throw LauncherError.invalid("Archive inspection or extraction failed.") }
    return String(decoding:data,as:UTF8.self)
}
func installArchive(_ zip:URL,_ release:Release,_ a:Asset) throws {
    let size = try zip.resourceValues(forKeys:[.fileSizeKey]).fileSize
    guard Int64(size ?? -1) == a.bytes, try hashFile(zip) == a.sha256 else {throw LauncherError.invalid("Download checksum or byte count mismatch.")}
    try fm.createDirectory(at:root,withIntermediateDirectories:true)
    guard try root.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink != true else {throw LauncherError.invalid("Install directory is a link.")}
    let target=root.appendingPathComponent(release.version,isDirectory:true)
    guard !fm.fileExists(atPath:target.path) else {throw LauncherError.invalid("Version folder already exists. Nothing was overwritten.")}
    let stage=root.appendingPathComponent(".stage-"+UUID().uuidString,isDirectory:true)
    try fm.createDirectory(at:stage,withIntermediateDirectories:false)
    defer {try? fm.removeItem(at:stage)}
    let names=try run("/usr/bin/unzip",["-Z","-1",zip.path])
    for name in names.split(separator:"\n") {
        let parts=name.split(separator:"/",omittingEmptySubsequences:false)
        guard !name.hasPrefix("/"), !name.contains("\\"), !parts.contains(".."),
              (name.hasPrefix("Simscraft Studio.app/") || name == "Simscraft Studio.app" || name.hasPrefix("__MACOSX/")) else {throw LauncherError.invalid("Unexpected ZIP layout.")}
    }
    _=try run("/usr/bin/ditto",["-x","-k",zip.path,stage.path])
    let app=stage.appendingPathComponent("Simscraft Studio.app",isDirectory:true)
    guard fm.isExecutableFile(atPath:app.appendingPathComponent("Contents/MacOS/SimscraftStudio").path) else {throw LauncherError.invalid("SimsCraft application missing.")}
    try fm.moveItem(at:stage,to:target)
}
@main struct WPSLauncher: App {
    var body: some Scene { WindowGroup("Wolfpack Studios Launcher") { LauncherView().frame(minWidth: 660,minHeight: 410) } }
}
struct LauncherView: View {
    @State private var release:Release?
    @State private var status="Checking SimsCraft catalog…"
    @State private var current=installed()?.0 ?? "Not installed through Launcher"
    @State private var busy=false
    @State private var confirm=false
    var body: some View {
        VStack(alignment:.leading,spacing:16) {
            Text("WOLFPACK STUDIOS").font(.system(size:29,weight:.black)).foregroundStyle(.red)
            Text("GAME & APP LIBRARY · macOS").font(.caption).foregroundStyle(.secondary)
            Divider()
            Text("SimsCraft Studio").font(.largeTitle.bold())
            Text("Character Studio · SimSort · ModWatch")
            Text("Installed: "+current).foregroundStyle(.secondary)
            Text(status).font(.callout).textSelection(.enabled)
            if busy {ProgressView().controlSize(.small)}
            HStack {
                Button("Launch"){if let app=installed()?.1 {NSWorkspace.shared.openApplication(at:app,configuration:NSWorkspace.OpenConfiguration()){_,_ in}}}.disabled(installed()==nil || busy)
                Button("Check updates"){Task{await check()}}.disabled(busy)
                Button("Download / install"){confirm=true}.buttonStyle(.borderedProminent).disabled(busy || release==nil || (installed()?.0 ?? "") >= (release?.version ?? ""))
            }
            Spacer()
            Text("Letterlocked and Beyond the Ring currently have Windows builds only.").font(.caption)
            Link("Wolfpack Studios downloads",destination:downloadsURL)
        }.padding(26).task{await check()}
        .confirmationDialog("Install the verified SimsCraft alpha in a new version folder? Your existing apps, saves and mods are preserved.",isPresented:$confirm){
            Button("Install"){Task{await update()}}
        }
    }
    @MainActor func check() async {
        busy=true;defer{busy=false}
        do {
            let (data,resp)=try await URLSession.shared.data(from:catalogURL)
            guard (resp as? HTTPURLResponse)?.statusCode==200, data.count<65536 else {throw LauncherError.invalid("Catalog unavailable.")}
            let c=try JSONDecoder().decode(Catalog.self,from:data);_ = try validated(c)
            release=c.release; current=installed()?.0 ?? "Not installed through Launcher"
            status="Available: "+c.release.version+" (alpha)."
        } catch { release=nil;status="Update check failed: "+error.localizedDescription }
    }
    @MainActor func update() async {
        guard let r=release, let a=r.platforms[platform] else {return}
        busy=true;defer{busy=false}
        status="Downloading and verifying SimsCraft…"
        do {
            let (temp,response)=try await URLSession.shared.download(from:a.url)
            defer{try? fm.removeItem(at:temp)}
            guard (response as? HTTPURLResponse)?.statusCode==200 else {throw LauncherError.invalid("Download failed.")}
            try await Task.detached(priority:.userInitiated){try installArchive(temp,r,a)}.value
            current=installed()?.0 ?? "Installed";status="SimsCraft "+r.version+" installed. Select Launch."
        } catch {status="Installation stopped: "+error.localizedDescription}
    }
}
