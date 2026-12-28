import UIKit
import WebKit

@main
final class App: UIResponder, UIApplicationDelegate, WKNavigationDelegate {
    var window: UIWindow?
    private let host = "virahitvin8.github.io"
    private lazy var offline = URL(string: page.absoluteString + "#offline")!

    private func trusted(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == host && (url.port ?? 443) == 443 &&
            url.user == nil && url.password == nil
    }

    private let page = Bundle.main.url(forResource: "connect", withExtension: "html")!

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let controller = UIViewController()
        let web = WKWebView()
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = true
        controller.view = web
        let window = UIWindow(frame: UIScreen.main.bounds)
        self.window = window
        window.rootViewController = controller
        window.makeKeyAndVisible()
        web.loadFileURL(page, allowingReadAccessTo: page)
        return true
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let frame = action.targetFrame, let url = action.request.url else {
            return decisionHandler(.cancel)
        }
        if frame.isMainFrame && (url == page || url == offline) {
            return decisionHandler(.allow)
        }
        guard trusted(url) else { return decisionHandler(.cancel) }
        if frame.isMainFrame && action.navigationType == .linkActivated &&
            (webView.url == page || webView.url == offline) &&
            url.absoluteString == "https://\(host)/SnapSphere/#external" {
            UIApplication.shared.open(URL(string: "https://\(host)/SnapSphere/")!)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard let url = response.response.url else { return decisionHandler(.cancel) }
        if response.isForMainFrame && (url == page || url == offline) {
            return decisionHandler(.allow)
        }
        if !trusted(url) || ((response.response as? HTTPURLResponse)?.statusCode ?? 200) >= 400 {
            decisionHandler(.cancel)
            if response.isForMainFrame { showRetry(webView) }
            return
        }
        decisionHandler(.allow)
    }

    private func showRetry(_ webView: WKWebView) {
        webView.loadFileURL(offline, allowingReadAccessTo: page)
    }

    private func handleFailure(_ webView: WKWebView, _ error: NSError) {
        if error.code == NSURLErrorCancelled || (error.domain == "WebKitErrorDomain" && error.code == 102) { return }
        if let url = error.userInfo[NSURLErrorFailingURLErrorKey] as? URL, url.isFileURL { return }
        showRetry(webView)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        handleFailure(webView, error as NSError)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleFailure(webView, error as NSError)
    }
}
