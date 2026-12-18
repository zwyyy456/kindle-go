import AppKit
import Foundation
import WebKit

// Usage: swift export.swift <input.html> <output.png> [width] [height] [scale]
let args = CommandLine.arguments
guard args.count >= 3 else {
    fputs("Usage: swift export.swift <input.html> <output.png> [width=1200] [height=1600] [scale=2]\n", stderr)
    exit(1)
}

let inputURL = URL(fileURLWithPath: args[1]).standardizedFileURL
let outputURL = URL(fileURLWithPath: args[2]).standardizedFileURL
let width = args.count >= 4 ? (Double(args[3]) ?? 1200.0) : 1200.0
let height = args.count >= 5 ? (Double(args[4]) ?? 1600.0) : 1600.0
let scale = args.count >= 6 ? (Double(args[5]) ?? 2.0) : 2.0

final class PosterExporter: NSObject, WKNavigationDelegate {
    let window: NSWindow
    let webView: WKWebView
    let outputURL: URL
    let width: Double
    let height: Double
    let scale: Double

    init(inputURL: URL, outputURL: URL, width: Double, height: Double, scale: Double) {
        self.outputURL = outputURL
        self.width = width
        self.height = height
        self.scale = scale

        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")

        let frame = NSRect(x: 0, y: 0, width: width, height: height)
        self.webView = WKWebView(frame: frame, configuration: config)

        self.window = NSWindow(
            contentRect: frame,
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        self.window.contentView = self.webView
        super.init()
        self.webView.navigationDelegate = self
        self.webView.loadFileURL(inputURL, allowingReadAccessTo: inputURL.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // Allow fonts and local images a brief moment to settle
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) {
            self.capture()
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fputs("Navigation failed: \(error.localizedDescription)\n", stderr)
        exit(1)
    }

    private func capture() {
        let snapConfig = WKSnapshotConfiguration()
        snapConfig.rect = CGRect(x: 0, y: 0, width: width, height: height)
        snapConfig.snapshotWidth = NSNumber(value: width * scale)

        webView.takeSnapshot(with: snapConfig) { image, error in
            if let error = error {
                fputs("Snapshot failed: \(error.localizedDescription)\n", stderr)
                exit(1)
            }
            guard let image = image else {
                fputs("Snapshot returned nil image\n", stderr)
                exit(1)
            }
            guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
                fputs("Failed to obtain CGImage\n", stderr)
                exit(1)
            }
            let rep = NSBitmapImageRep(cgImage: cgImage)
            rep.size = NSSize(width: self.width * self.scale, height: self.height * self.scale)
            guard let pngData = rep.representation(using: .png, properties: [:]) else {
                fputs("Failed to encode PNG\n", stderr)
                exit(1)
            }
            do {
                try pngData.write(to: self.outputURL)
                print("Exported \(cgImage.width)x\(cgImage.height) PNG -> \(self.outputURL.path)")
                exit(0)
            } catch {
                fputs("Failed to write PNG: \(error.localizedDescription)\n", stderr)
                exit(1)
            }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let exporter = PosterExporter(inputURL: inputURL, outputURL: outputURL, width: width, height: height, scale: scale)
_ = exporter
app.run()
