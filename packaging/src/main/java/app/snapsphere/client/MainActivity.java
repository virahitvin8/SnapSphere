package app.snapsphere.client;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;

public final class MainActivity extends Activity {
    private WebView web;
    private PermissionRequest camera;
    private void finishCamera(boolean allowed) {
        PermissionRequest request = camera;
        camera = null;
        if (request == null) return;
        Uri current = Uri.parse(String.valueOf(web.getUrl()));
        if (allowed && trusted(current))
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else request.deny();
    }
    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == 2) finishCamera(results.length == 1 &&
            results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED);
    }
    private static final String PAGE = "file:///android_asset/connect.html";
    private static final String HOST = "virahitvin8.github.io";
    private static boolean trusted(Uri url) {
        String authority = url.getEncodedAuthority();
        return "https".equals(url.getScheme()) &&
            (HOST.equals(authority) || (HOST + ":443").equals(authority));
    }

    private void offline() {
        web.stopLoading();
        web.loadUrl(PAGE + "#offline");
    }

    private ValueCallback<Uri[]> pending;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!trusted(url)) return true;
                if (request.isForMainFrame() && request.hasGesture() &&
                        ("https://" + HOST + "/SnapSphere/#external").equals(url.toString()) &&
                        (PAGE.equals(view.getUrl()) || (PAGE + "#offline").equals(view.getUrl()))) {
                    Intent browser = new Intent(Intent.ACTION_VIEW, url.buildUpon().fragment(null).build());
                    try { startActivity(browser); }
                    catch (android.content.ActivityNotFoundException e) {
                        android.widget.Toast.makeText(MainActivity.this, "Install a web browser to continue", android.widget.Toast.LENGTH_SHORT).show();
                    }
                    return true;
                }
                return false;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                // WebView skips shouldOverrideUrlLoading for form POSTs.
                Uri url = request.getUrl();
                if (request.isForMainFrame() && !trusted(url) &&
                        !PAGE.equals(url.buildUpon().fragment(null).toString())) {
                    return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", null, null);
                }
                return null;
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && trusted(request.getUrl())) offline();
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && trusted(request.getUrl())) offline();
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (url.equals(PAGE + "#offline")) view.clearHistory();
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                Uri origin = request.getOrigin();
                if (!trusted(origin) || camera != null ||
                    !java.util.Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                    request.deny();
                    return;
                }
                camera = request;
                if (checkSelfPermission(android.Manifest.permission.CAMERA) ==
                        android.content.pm.PackageManager.PERMISSION_GRANTED) finishCamera(true);
                else requestPermissions(new String[]{android.Manifest.permission.CAMERA}, 2);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (camera == request) camera = null;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result,
                                                       FileChooserParams params) {
                if (pending != null) pending.onReceiveValue(null);
                pending = result;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                startActivityForResult(pick, 1);
                return true;
            }
        });
        web.loadUrl(PAGE);
    }

    @Override protected void onActivityResult(int code, int status, Intent data) {
        super.onActivityResult(code, status, data);
        if (code == 1 && pending != null) {
            pending.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(status, data));
            pending = null;
        }
    }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
