import UIKit
import WebKit

@main
final class App: UIResponder, UIApplicationDelegate, WKNavigationDelegate {
    var window: UIWindow?
    private var server: URL?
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
        if server == nil && url == page { return decisionHandler(.allow) }
        guard url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else {
            return decisionHandler(.cancel)
        }
        if frame.isMainFrame {
            if server == nil && url.fragment == "external" && webView.url?.path == page.path {
                var components = URLComponents(url: url, resolvingAgainstBaseURL: false)
                components?.fragment = nil
                if let address = components?.url { UIApplication.shared.open(address) }
                return decisionHandler(.cancel)
            }
            if server == nil { server = url }
            guard url.host == server?.host, (url.port ?? 443) == (server?.port ?? 443) else {
                return decisionHandler(.cancel)
            }
        }
        decisionHandler(.allow)
    }
}
